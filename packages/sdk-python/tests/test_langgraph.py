from __future__ import annotations

import asyncio
import json
import threading
from collections.abc import Callable, Iterator
from typing import Annotated, Any

import pytest
from conftest import FakeApp

from missionglass import Missionglass, MissionglassError

pytest.importorskip("langgraph")
pytest.importorskip("langchain")

from langchain.agents import create_agent
from langchain.tools import tool
from langchain_core.language_models.fake_chat_models import GenericFakeChatModel
from langchain_core.messages import AIMessage, ToolMessage
from langchain_core.tools import InjectedToolCallId
from langgraph.checkpoint.memory import InMemorySaver
from langgraph.graph import START, MessagesState, StateGraph
from langgraph.types import Command, interrupt

import missionglass.langgraph as connection

ASK = {"messages": [("user", "Add a password reset")]}


class Model(GenericFakeChatModel):
    """Says what it is told, without a real model."""

    def bind_tools(self, *_args: Any, **_kwargs: Any) -> Any:
        return self


def model(*answers: AIMessage | str) -> Model:
    return Model(messages=iter([AIMessage(a) if isinstance(a, str) else a for a in answers]))


def call(name: str, call_id: str, said: str = "", **args: Any) -> AIMessage:
    usage = {"input_tokens": 5, "output_tokens": 2, "total_tokens": 7}
    calls = [{"name": name, "args": args, "id": call_id}]
    return AIMessage(said, tool_calls=calls, usage_metadata=usage)


@pytest.fixture
def record(app: FakeApp) -> Iterator[Callable[..., Callable[[], list[dict[str, Any]]]]]:
    clients: list[Missionglass] = []

    def start(messages: bool = True, **options: Any) -> Callable[[], list[dict[str, Any]]]:
        capture = {"messageContent": messages, "toolInputs": True, "toolOutputs": True}
        app.ping = (200, {"ok": True, "projectId": "p", "projectName": "T", "capture": capture})
        settings = {"capture_messages": messages, "endpoint": app.endpoint, **options}
        glass = connection.connect(project_id="p", api_key="k", **settings)
        clients.append(glass)

        def events() -> list[dict[str, Any]]:
            assert glass.flush(5)
            return app.events

        return events

    yield start
    for glass in clients:
        glass.close()


def talk(events: list[dict[str, Any]]) -> list[tuple[str, str, str | None]]:
    return [
        (e["agentId"], e["receiverAgentId"], e.get("payload", {}).get("message"))
        for e in events
        if "receiverAgentId" in e
    ]


def of(events: list[dict[str, Any]], kind: str) -> list[dict[str, Any]]:
    return [e for e in events if e["eventType"] == kind]


@tool
def run_tests(path: str) -> str:
    """Runs the tests."""
    if path == "bad":
        raise ValueError("disk full")
    return "1 failed"


def test_one_agent_talks_with_the_user(record: Any) -> None:
    events = record(capture_tool_inputs=True, capture_tool_outputs=True)
    agent = create_agent(
        model(call("run_tests", "1", path="a"), "All tests pass"), tools=[run_tests], name="Solo"
    )
    assert agent.invoke(ASK)["messages"][-1].content == "All tests pass"

    seen = events()
    assert talk(seen) == [
        ("user", "Solo", "Add a password reset"),
        ("Solo", "user", "All tests pass"),
    ]
    called, done = of(seen, "agent.tool.called")[0], of(seen, "agent.tool.completed")[0]
    assert called["agentId"] == "Solo"
    assert called["payload"]["toolInput"] == {"path": "a"}
    assert done["payload"]["toolOutput"] == "1 failed"
    assert done["payload"]["toolCallId"] == called["payload"]["toolCallId"]
    assert seen[0]["eventType"] == "mission.started"
    assert seen[0]["payload"]["goal"] == "Add a password reset"
    assert seen[-1]["eventType"] == "mission.completed"
    assert {e["missionId"] for e in seen} == {seen[0]["missionId"]}
    usage = [e["payload"].get("usage") for e in of(seen, "agent.status.changed")]
    assert {"inputTokens": 5, "outputTokens": 2} in usage


def test_an_agent_without_a_name(record: Any) -> None:
    events = record()
    create_agent(model("hi")).invoke(ASK)
    assert [a for a, _, _ in talk(events())] == ["user", "Agent"]


def test_a_tool_that_does_not_exist_is_a_failed_call(record: Any) -> None:
    events = record()
    agent = create_agent(model(call("no_such_tool", "1"), "Done"), tools=[run_tests], name="Solo")
    agent.invoke(ASK)
    (failed,) = of(events(), "agent.tool.completed")
    assert failed["payload"]["toolName"] == "no_such_tool"
    assert failed["payload"]["error"]["code"] == "unknown_tool"


def test_a_refused_call_is_not_an_unknown_tool(record: Any) -> None:
    events = record()

    def agent(state: Any) -> Any:
        asked = model(call("run_tests", "1", path="a")).invoke(state["messages"])
        return {"messages": [asked]}

    def person(state: Any) -> Any:
        return {"messages": [ToolMessage("Refused", tool_call_id="1", status="error")]}

    graph = StateGraph(MessagesState)
    graph.add_node("agent", agent)
    graph.add_node("person", person)
    graph.add_node("answer", speaks("answer"))
    graph.add_edge(START, "agent")
    graph.add_edge("agent", "person")
    graph.add_edge("person", "answer")
    graph.compile().invoke(ASK)
    (refused,) = of(events(), "agent.tool.completed")
    assert refused["payload"]["error"]["code"] == "not_run"


def test_agents_that_call_each_other_as_tools(record: Any) -> None:
    events = record()
    nova = create_agent(model("All six pass", "green again", "still green"), name="Nova")

    @tool
    def ask_nova(text: str) -> str:
        """Asks Nova."""
        return str(nova.invoke({"messages": [("user", text)]})["messages"][-1].content)

    again = [call("ask_nova", str(i), text="Please add an expiry.") for i in range(3)]
    create_agent(model(*again, "Approved"), tools=[ask_nova], name="Sherlock").invoke(ASK)

    seen = events()
    asked, answered = ("Sherlock", "Nova", "Please add an expiry."), ("Nova", "Sherlock")
    assert talk(seen) == [
        ("user", "Sherlock", "Add a password reset"),
        asked,
        (*answered, "All six pass"),
        asked,
        (*answered, "green again"),
        asked,
        (*answered, "still green"),
        ("Sherlock", "user", "Approved"),
    ]
    # The app finds the repetition by this fingerprint.
    prints = {
        e["payload"]["fingerprint"]
        for e in seen
        if e.get("agentId") == "Sherlock" and e.get("receiverAgentId") == "Nova"
    }
    assert len(prints) == 1
    assert len(of(seen, "mission.started")) == 1
    # One loop raises one alert, so only the messages may look repeated.
    assert [("fingerprint" in e["payload"]) for e in of(seen, "agent.tool.called")] == [
        True,
        False,
        False,
    ]


def transfer(to: str) -> Any:
    @tool(f"transfer_to_{to}")
    def hand_over(tool_call_id: Annotated[str, InjectedToolCallId]) -> Any:
        """Hands over."""
        done = ToolMessage("ok", tool_call_id=tool_call_id)
        return Command(goto=to, graph=Command.PARENT, update={"messages": [done]})

    return hand_over


def test_handoffs_between_agents_in_a_graph(record: Any) -> None:
    events = record()
    nova = create_agent(
        model(call("transfer_to_sherlock", "1", "Ready for review")),
        tools=[transfer("sherlock")],
        name="nova",
    )
    graph = StateGraph(MessagesState)
    graph.add_node("nova", nova, destinations=("sherlock",))
    graph.add_node("sherlock", create_agent(model("Approved"), name="sherlock"))
    graph.add_edge(START, "nova")
    graph.compile().invoke(ASK)

    seen = events()
    assert talk(seen) == [
        ("user", "nova", "Add a password reset"),
        ("nova", "sherlock", "Ready for review"),
        ("sherlock", "user", "Approved"),
    ]
    assert [e["agentId"] for e in of(seen, "agent.handoff")] == ["nova"]
    assert not of(seen, "agent.failed") and not of(seen, "mission.failed")


def speaks(name: str) -> Callable[[Any], Any]:
    said = model(f"from {name}")
    return lambda state: {"messages": [said.invoke(state["messages"])]}


def test_agents_that_work_side_by_side(record: Any) -> None:
    events = record()
    graph = StateGraph(MessagesState)
    for name in ("plan", "a", "b", "join"):
        graph.add_node(name, speaks(name))
    graph.add_node("format", lambda state: {})
    graph.add_edge(START, "plan")
    graph.add_edge("plan", "a")
    graph.add_edge("plan", "b")
    graph.add_edge(["a", "b"], "format")
    graph.add_edge("format", "join")
    graph.compile().invoke(ASK)

    said = talk(events())
    assert said[0] == ("user", "plan", "Add a password reset")
    assert sorted(said[1:3]) == [("plan", "a", "from plan"), ("plan", "b", "from plan")]
    assert sorted(said[3:5]) == [("a", "join", "from a"), ("b", "join", "from b")]
    assert said[5:] == [("join", "user", "from join")]


def test_nodes_that_use_no_langchain_model(record: Any) -> None:
    events = record()

    def nova(state: Any) -> Any:
        return Command(goto="sherlock", update={"messages": [("ai", "All six pass")]})

    def sherlock(state: Any) -> Any:
        goto = "nova" if len(state["messages"]) < 4 else "__end__"
        return Command(goto=goto, update={"messages": [("ai", "Add an expiry")]})

    graph = StateGraph(MessagesState)
    graph.add_node("nova", nova, destinations=("sherlock",))
    graph.add_node("sherlock", sherlock, destinations=("nova", "__end__"))
    graph.add_edge(START, "nova")
    asyncio.run(graph.compile().ainvoke(ASK))

    seen = events()
    assert talk(seen) == [
        ("user", "nova", "Add a password reset"),
        ("nova", "sherlock", "All six pass"),
        ("sherlock", "nova", "Add an expiry"),
        ("nova", "sherlock", "All six pass"),
        ("sherlock", "user", "Add an expiry"),
    ]
    assert len(of(seen, "agent.handoff")) == 3


def test_a_pause_for_a_person_is_one_mission(record: Any) -> None:
    events = record()

    def ask(state: Any) -> Any:
        first = model("May I delete it?").invoke(state["messages"])
        return {"messages": [first, ("ai", "Deleted: " + interrupt("ok?"))]}

    graph = StateGraph(MessagesState)
    graph.add_node("cleaner", ask)
    graph.add_edge(START, "cleaner")
    compiled = graph.compile(checkpointer=InMemorySaver())
    thread: Any = {"configurable": {"thread_id": "t1"}}
    compiled.invoke(ASK, thread)
    assert [e["agentId"] for e in of(events(), "agent.paused")] == ["cleaner"]
    assert not of(events(), "mission.completed")
    compiled.invoke(Command(resume="yes"), thread)

    seen = events()
    assert len(of(seen, "mission.started")) == len(of(seen, "mission.completed")) == 1
    assert ("user", "cleaner", "yes") in talk(seen)
    assert talk(seen)[-1] == ("cleaner", "user", "Deleted: yes")


def test_a_failure_names_the_agent_and_still_reaches_the_program(record: Any) -> None:
    events = record()
    agent = create_agent(model(call("run_tests", "1", path="bad")), tools=[run_tests], name="Solo")
    with pytest.raises(ValueError, match="disk full"):
        agent.invoke(ASK)

    seen = events()
    assert of(seen, "agent.tool.completed")[0]["payload"]["error"]["message"] == "disk full"
    assert [e["agentId"] for e in of(seen, "agent.failed")] == ["Solo"]
    assert seen[-1]["eventType"] == "mission.failed"


def test_a_stream_nobody_reads_to_the_end_is_not_a_failure(record: Any) -> None:
    events = record()
    graph = StateGraph(MessagesState)
    graph.add_node("x", speaks("x"))
    graph.add_node("y", speaks("y"))
    graph.add_edge(START, "x")
    graph.add_edge("x", "y")
    stream = graph.compile().stream(ASK)
    next(iter(stream))
    stream.close()
    assert events()[-1]["eventType"] == "mission.completed"


def test_no_text_leaves_the_program_unless_it_is_turned_on(record: Any) -> None:
    events = record(messages=False)
    agent = create_agent(
        model(call("run_tests", "1", "secret thought", path="secret path"), "secret answer"),
        tools=[run_tests],
        name="Solo",
    )
    agent.invoke({"messages": [("user", "secret question")]})
    seen = events()
    assert "secret" not in json.dumps(seen)
    assert "1 failed" not in json.dumps(seen)
    assert seen[0]["payload"]["goal"] == "Solo run"
    assert len(talk(seen)) == 2


def test_the_goal_quotes_nothing_if_the_project_keeps_no_messages(app: FakeApp) -> None:
    glass = connection.connect(
        project_id="p", api_key="k", endpoint=app.endpoint, capture_messages=True
    )
    create_agent(model("hi"), name="Solo").invoke(ASK)
    glass.close()
    assert app.events[0]["payload"]["goal"] == "Solo run"


def test_several_runs_at_once_stay_apart(record: Any) -> None:
    events = record()

    async def main() -> None:
        agents = [create_agent(model(f"answer {i}"), name=f"A{i}") for i in range(20)]
        asks = [{"messages": [("user", f"question {i}")]} for i in range(20)]
        await asyncio.gather(*(a.ainvoke(q) for a, q in zip(agents, asks, strict=True)))

    asyncio.run(main())
    others = [
        threading.Thread(target=lambda: create_agent(model("x"), name="T").invoke(ASK))
        for _ in range(10)
    ]
    for thread in others:
        thread.start()
    for thread in others:
        thread.join()

    seen = events()
    missions: dict[str, list[dict[str, Any]]] = {}
    for event in seen:
        missions.setdefault(event["missionId"], []).append(event)
    assert len(missions) == 30
    assert all(
        len(talk(m)) == 2 and m[-1]["eventType"] == "mission.completed" for m in missions.values()
    )
    for i in range(20):
        assert ("user", f"A{i}", f"question {i}") in talk(seen)
    assert not connection._recorder._runs and not connection._recorder._inputs


def test_connecting_again_replaces_and_closing_stops(record: Any, app: FakeApp) -> None:
    record()
    events = record()
    create_agent(model("hi"), name="Solo").invoke(ASK)
    assert len(of(events(), "mission.started")) == 1

    glass = connection._recorder._client
    assert glass is not None
    glass.close()
    create_agent(model("hi"), name="Solo").invoke(ASK)
    assert len(of(app.events, "mission.started")) == 1


def test_agents_run_when_the_app_is_closed(caplog: pytest.LogCaptureFixture) -> None:
    glass = connection.connect(
        project_id="p",
        api_key="k",
        endpoint="http://127.0.0.1:9",
        close_timeout=0.1,
        on_error=lambda _: None,
    )
    assert "Is the app open?" in caplog.text
    answer = create_agent(model("hi"), name="Solo").invoke(ASK)
    assert answer["messages"][-1].content == "hi"
    glass.close()


def test_a_broken_recorder_never_reaches_the_agent(
    record: Any, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    record()

    def broken(*_args: Any, **_kwargs: Any) -> None:
        raise RuntimeError("secret detail")

    monkeypatch.setattr(connection._recorder, "_track", broken)
    answer = create_agent(model("hi"), name="Solo").invoke(ASK)
    assert answer["messages"][-1].content == "hi"
    assert "secret detail" not in caplog.text


def test_models_and_chains_without_a_graph_are_left_out(record: Any) -> None:
    events = record()
    model("hi").invoke("hello")
    (model("hi") | (lambda message: message.content)).invoke("hello")
    assert events() == []
    assert not connection._recorder._runs and not connection._recorder._inputs


def test_a_client_or_options_but_not_both() -> None:
    glass = Missionglass(project_id="p", api_key="k")
    with pytest.raises(MissionglassError):
        connection.connect(glass, capture_messages=True)
    glass.close()


@pytest.mark.parametrize("name", ["Prüfer 1", "代理", "user", "-", "x" * 300])
def test_every_name_gives_a_valid_and_stable_id(name: str) -> None:
    import re

    made = connection._agent_id(name)
    assert re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._:-]{0,127}", made)
    assert made == connection._agent_id(name) != "user"
