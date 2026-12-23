"""Records LangGraph and LangChain agents without changes to their code.

::

    import missionglass.langgraph

    missionglass.langgraph.connect(env_file=".env", capture_messages=True)

Every run after that becomes a mission. The person who starts it appears as an agent named "User",
so a single agent has a conversation to look at too.
"""

from __future__ import annotations

import functools
import hashlib
import json
import logging
import re
import threading
import time
import uuid
from collections import OrderedDict
from collections.abc import Callable, Iterable, Mapping
from contextvars import ContextVar
from typing import Any, TypeVar, cast

try:
    from langchain_core.callbacks import BaseCallbackHandler
    from langchain_core.tracers.context import register_configure_hook
except ImportError as error:
    raise ImportError(
        "missionglass.langgraph needs LangGraph: pip install langgraph langchain"
    ) from error

from . import _content as content
from ._client import Missionglass, MissionglassError, _describe

__all__ = ["connect"]

_USER = "user"
#: The names that ready-made agents give their own steps. They say nothing about who the agent is.
_INNER_STEPS = {"model", "agent", "tools"}
_UNNAMED = "LangGraph"
_MAX_PAUSED = 100
_GOAL_LENGTH = 300
_log = logging.getLogger("missionglass")
_F = TypeVar("_F", bound=Callable[..., None])


def connect(client: Missionglass | None = None, **options: Any) -> Missionglass:
    """Starts recording every LangGraph run in this program.

    :param client: An existing client. Without one, ``options`` go to :class:`Missionglass`.
    :returns: The client. Closing it stops the recording. Calling ``connect`` again replaces it.
    """
    if client is not None and options:
        raise MissionglassError("Pass either a client or its options, not both")
    glass = client or Missionglass(**options)
    try:
        kept = bool(glass.ping().get("capture", {}).get("messageContent"))
    except MissionglassError as problem:
        _log.warning("%s Your agents run as usual.", problem)
        kept = False
    # A goal is always stored, so it may only quote a request where both sides allow message text.
    _recorder.use(glass, quote_goal=kept and glass._capture["message"])
    return glass


class _Run:
    """One step LangChain reports: a graph, a node of it, a tool or a call to a model."""

    __slots__ = ("agent", "called", "id", "kind", "meta", "name", "parent", "started")

    def __init__(
        self, run_id: Any, parent: _Run | None, kind: str, name: str, meta: Mapping[str, Any]
    ) -> None:
        self.id = run_id
        self.parent = parent
        self.kind = kind
        self.name = name
        self.meta = meta
        self.started = time.perf_counter()
        #: Who does this step, once that is known.
        self.agent: str | None = None
        #: For a tool that is an agent itself: that agent.
        self.called: str | None = None

    @property
    def is_node(self) -> bool:
        return (
            self.kind == "chain"
            and self.parent is not None
            and self.parent.kind == "chain"
            and self.meta.get("langgraph_node") == self.name
            # Whatever runs inside a node inherits its details, even a graph of the same name.
            and self.meta.get("langgraph_checkpoint_ns")
            != self.parent.meta.get("langgraph_checkpoint_ns")
        )

    def above(self) -> Iterable[_Run]:
        run = self.parent
        while run is not None:
            yield run
            run = run.parent


class _Mission:
    def __init__(self, mission_id: str, name: str) -> None:
        self.id = mission_id
        self.name = name
        self.begin()
        self.agents: dict[str, str] = {}
        #: Tools that turned out to be agents.
        self.agent_tools: set[str] = set()

    def begin(self) -> None:
        """Forgets the run before a pause. The agents stay."""
        self.request: Any = None
        self.said: dict[str, str] = {}
        #: Per graph and step: who spoke in which node.
        self.steps: dict[Any, dict[int, dict[Any, str]]] = {}
        self.asked: dict[str, tuple[str, str, Any]] = {}
        self.handed_over: set[str] = set()
        self.last: str | None = None
        self.failed: str | None = None
        self.paused = False


def _safely(method: _F) -> _F:
    """Recording must never disturb an agent, whatever a graph contains."""

    @functools.wraps(method)
    def wrapper(self: _Recorder, *args: Any, **kwargs: Any) -> None:
        client = self._client
        if client is None or client._closed:
            return
        try:
            with self._lock:
                method(self, *args, **kwargs)
        except Exception as problem:
            _log.warning("A LangGraph step was not recorded: %s", type(problem).__name__)

    return cast(_F, wrapper)


class _Recorder(BaseCallbackHandler):
    #: Keeps the order of events in async programs. Recording only adds to a buffer.
    run_inline = True

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._client: Missionglass | None = None
        self._quote_goal = False
        self._reset()

    def _reset(self) -> None:
        self._runs: dict[Any, _Run] = {}
        self._missions: dict[Any, _Mission] = {}
        self._inputs: dict[Any, Any] = {}
        #: Missions that wait for a person, by LangGraph's thread id.
        self._paused: OrderedDict[str, _Mission] = OrderedDict()

    def use(self, client: Missionglass, quote_goal: bool) -> None:
        with self._lock:
            self._client = client
            self._quote_goal = quote_goal
            self._reset()

    # --- What LangChain reports ------------------------------------------------------------------

    @_safely
    def on_chain_start(
        self,
        serialized: Any,
        inputs: Any,
        *,
        run_id: Any,
        parent_run_id: Any = None,
        metadata: Mapping[str, Any] | None = None,
        name: str | None = None,
        **_: Any,
    ) -> None:
        run = self._add(run_id, parent_run_id, "chain", name or _UNNAMED, metadata)
        if run is not None and run.parent is None:
            self._inputs[run.id] = inputs

    @_safely
    def on_chain_end(self, outputs: Any, *, run_id: Any, **_: Any) -> None:
        run = self._runs.get(run_id)
        if run is None:
            return
        if run.is_node and run.name not in _INNER_STEPS:
            self._node_ended(run, outputs)
        if run.parent is None:
            self._ended(run, None)
        else:
            self._runs.pop(run_id)

    @_safely
    def on_chain_error(self, error: BaseException, *, run_id: Any, **_: Any) -> None:
        run = self._runs.get(run_id)
        if run is None:
            return
        kinds = {kind.__name__ for kind in type(error).__mro__}
        # LangGraph hands work over and waits for people by raising. A caller that stops reading a
        # stream ends the run as well. None of these is a failure.
        failed = not kinds & {"GraphBubbleUp", "GeneratorExit"}
        mission = self._missions.get(self._root(run).id)
        if mission is not None:
            agent = self._agent_at(run)
            if "GraphInterrupt" in kinds:
                mission.paused = True
                mission.last = agent or mission.last
            elif failed and mission.failed is None:
                mission.failed = agent or mission.last
        if run.parent is None:
            self._ended(run, error if failed else None)
        else:
            self._runs.pop(run_id)

    @_safely
    def on_chat_model_start(
        self,
        serialized: Any,
        messages: list[list[Any]],
        *,
        run_id: Any,
        parent_run_id: Any = None,
        metadata: Mapping[str, Any] | None = None,
        **_: Any,
    ) -> None:
        self._model_started(run_id, parent_run_id, metadata, messages[0] if messages else [])

    @_safely
    def on_llm_start(
        self,
        serialized: Any,
        prompts: list[str],
        *,
        run_id: Any,
        parent_run_id: Any = None,
        metadata: Mapping[str, Any] | None = None,
        **_: Any,
    ) -> None:
        self._model_started(run_id, parent_run_id, metadata, [])

    @_safely
    def on_llm_end(self, response: Any, *, run_id: Any, **_: Any) -> None:
        run = self._runs.pop(run_id, None)
        if run is None or run.agent is None:
            return
        mission = self._missions[self._root(run).id]
        answer = response.generations[0][0]
        message = getattr(answer, "message", None)
        text = _text(message) if message is not None else str(answer.text)
        if text:
            mission.said[run.agent] = text
        for call in getattr(message, "tool_calls", None) or []:
            if call.get("id"):
                mission.asked[call["id"]] = (run.agent, call["name"], call.get("args"))
        usage = getattr(message, "usage_metadata", None) or {}
        counts = {
            "inputTokens": usage.get("input_tokens"),
            "outputTokens": usage.get("output_tokens"),
        }
        self._track(
            "agent.status.changed",
            mission,
            run.agent,
            {
                "status": "working",
                "usage": {key: value for key, value in counts.items() if value is not None} or None,
            },
        )

    @_safely
    def on_llm_error(self, error: BaseException, *, run_id: Any, **_: Any) -> None:
        self._runs.pop(run_id, None)

    @_safely
    def on_tool_start(
        self,
        serialized: Mapping[str, Any] | None,
        input_str: str,
        *,
        run_id: Any,
        parent_run_id: Any = None,
        metadata: Mapping[str, Any] | None = None,
        inputs: Any = None,
        name: str | None = None,
        tool_call_id: str | None = None,
        **_: Any,
    ) -> None:
        name = name or (serialized or {}).get("name") or "tool"
        run = self._add(run_id, parent_run_id, "tool", name, metadata)
        if run is None:
            return
        self._inputs[run.id] = given = input_str if inputs is None else inputs
        mission = self._missions.get(self._root(run).id)
        if mission is None:
            return
        asked = mission.asked.pop(tool_call_id or "", None)
        run.agent = asked[0] if asked else self._agent_at(run) or mission.last
        if run.agent:
            # The message to that agent holds the input. Twice would raise two alerts for one loop.
            details = {} if name in mission.agent_tools else {"toolInput": given}
            self._track("agent.tool.called", mission, run.agent, self._call(run, **details))

    @_safely
    def on_tool_end(self, output: Any, *, run_id: Any, **_: Any) -> None:
        run = self._runs.get(run_id)
        if run is None:
            return
        failed = getattr(output, "status", None) == "error"
        # A tool that hands over returns a command, which is LangGraph's business.
        moves = bool(getattr(output, "goto", None))
        answer = None if moves else getattr(output, "content", output)
        mission = self._missions.get(self._root(run).id)
        if mission is not None and moves and run.agent:
            mission.handed_over.add(run.agent)
        self._tool_ended(run, answer, _describe(_plain_text(answer)) if failed else None)

    @_safely
    def on_tool_error(self, error: BaseException, *, run_id: Any, **_: Any) -> None:
        run = self._runs.get(run_id)
        if run is None:
            return
        if any(kind.__name__ == "GraphBubbleUp" for kind in type(error).__mro__):
            self._tool_ended(run, None, None)
        else:
            self._tool_ended(run, None, _describe(error))

    # --- What it means ---------------------------------------------------------------------------

    def _add(
        self,
        run_id: Any,
        parent_id: Any,
        kind: str,
        name: str,
        meta: Mapping[str, Any] | None,
    ) -> _Run | None:
        parent = self._runs.get(parent_id)
        if parent is None and (parent_id is not None or kind != "chain"):
            return None  # It began before connect(), or no graph is involved.
        run = self._runs[run_id] = _Run(run_id, parent, kind, name, meta or {})
        return run

    @staticmethod
    def _root(run: _Run) -> _Run:
        while run.parent is not None:
            run = run.parent
        return run

    @staticmethod
    def _agent_at(run: _Run) -> str | None:
        """The agent that does this step, or in whose turn it happens."""
        if run.agent:
            return run.agent
        return next((above.agent for above in run.above() if above.agent), None)

    def _model_started(
        self, run_id: Any, parent_id: Any, meta: Mapping[str, Any] | None, messages: list[Any]
    ) -> None:
        meta = meta or {}
        run = self._add(run_id, parent_id, "model", "model", meta)
        if run is None:
            return
        node = next((above for above in run.above() if above.is_node or above.kind == "tool"), None)
        if node is None or node.kind == "tool":
            return  # A chain without a graph, or a tool that asks a model for help.
        turn, name = self._whose_turn(node)
        mission = self._mission_of(run)
        run.agent = self._take_turn(mission, turn, name, meta)
        self._calls_that_never_ran(mission, messages)
        self._track("agent.status.changed", mission, run.agent, {"status": "thinking"})

    @staticmethod
    def _whose_turn(node: _Run) -> tuple[_Run, str]:
        """Finds the step that is one whole turn of an agent, and the name of that agent."""
        if node.name not in _INNER_STEPS or node.parent is None:
            return node, node.name
        graph = node.parent
        name = graph.name if graph.name != _UNNAMED else None
        for above in graph.above():
            if above.kind == "tool":
                return graph, name or above.name
            if above.is_node:
                return above, name or above.name
        return graph, name or "Agent"

    def _mission_of(self, run: _Run) -> _Mission:
        root = self._root(run)
        mission = self._missions.get(root.id)
        if mission is not None:
            return mission
        given = self._inputs.pop(root.id, None)
        thread = root.meta.get("thread_id")
        waiting = self._paused.pop(str(thread), None) if thread is not None else None
        if waiting is not None:
            mission = waiting
            mission.begin()
        else:
            name = "LangGraph" if root.name == _UNNAMED else root.name
            mission = _Mission(f"mission-{uuid.uuid4()}", name)
        mission.request = _request(given)
        self._missions[root.id] = mission
        if waiting is None:
            quoted = _plain_text(mission.request) if self._quote_goal else ""
            goal = content.cut(" ".join(quoted.split()), _GOAL_LENGTH)
            self._track("mission.started", mission, None, {"goal": goal or f"{mission.name} run"})
        return mission

    def _take_turn(
        self, mission: _Mission, turn: _Run, name: str, meta: Mapping[str, Any] | None = None
    ) -> str:
        """Notes who speaks now. At the start of a turn, that is also who was spoken to."""
        if turn.agent:
            return turn.agent
        agent = turn.agent = self._agent(mission, name, meta or {})
        caller = next((above for above in turn.above() if above.kind == "tool"), None)
        if caller is not None and caller.agent and caller.called is None:
            caller.called = agent
            mission.agent_tools.add(caller.name)
            self._say(mission, caller.agent, agent, _only_value(self._inputs.get(caller.id)))
        elif caller is None:
            senders = self._senders(mission, turn)
            for sender in senders:
                self._say(mission, sender, agent, mission.said.get(sender))
            if not senders:
                self._agent(mission, "User", {})
                self._say(mission, _USER, agent, mission.request)
        for step in (turn, *turn.above()):
            if step.kind == "tool":
                break
            if step.is_node and step.parent is not None:
                number = int(step.meta.get("langgraph_step") or 0)
                mission.steps.setdefault(step.parent.id, {}).setdefault(number, {})[step.id] = agent
        if caller is None:
            mission.last = agent
        return agent

    @staticmethod
    def _senders(mission: _Mission, turn: _Run) -> list[str]:
        """The agents of the step before. Agents in the same step work side by side."""
        for step in (turn, *turn.above()):
            if not step.is_node or step.parent is None:
                continue
            now = int(step.meta.get("langgraph_step") or 0)
            earlier = [n for n in mission.steps.get(step.parent.id, {}) if n < now]
            if earlier:
                spoke = mission.steps[step.parent.id][max(earlier)].values()
                return [agent for agent in dict.fromkeys(spoke) if agent != turn.agent]
        return []

    def _say(self, mission: _Mission, sender: str, receiver: str, text: Any) -> None:
        kind = "agent.message.sent"
        if sender in mission.handed_over:
            mission.handed_over.discard(sender)
            if receiver != _USER:
                kind = "agent.handoff"
        # Without a text there is nothing to compare, so it must not look like a repetition.
        payload = {"message": text} if text not in (None, "", {}, []) else {}
        self._track(kind, mission, sender, payload, receiver)

    def _agent(self, mission: _Mission, name: str, meta: Mapping[str, Any]) -> str:
        known = mission.agents.get(name)
        if known is not None:
            return known
        agent = _USER if name == "User" else _agent_id(name)
        mission.agents[name] = agent
        user = agent == _USER
        self._track(
            "agent.registered",
            mission,
            agent,
            {
                "agentName": content.cut(name, content.SHORT_TEXT),
                "role": "Started this run" if user else None,
            },
            provider=_short(meta.get("ls_provider")),
            model=_short(meta.get("ls_model_name")),
            framework=None if user else "langgraph",
        )
        return agent

    def _node_ended(self, run: _Run, output: Any) -> None:
        """Handles nodes that ask a model in another way than through LangChain."""
        commands = output if isinstance(output, (list, tuple)) else [output]
        update, moves = output, False
        for command in commands:
            if hasattr(command, "goto"):
                update = command.update
                moves = moves or command.goto not in ((), [], "", "__end__")
        text = _last_answer(update)
        root = self._root(run)
        mission = self._missions.get(root.id)
        spoken = mission is not None and any(
            run.id in step for step in mission.steps.get(run.parent and run.parent.id, {}).values()
        )
        if not spoken:
            if not text:
                return  # A step without an answer is plumbing, not an agent.
            mission = self._mission_of(run)
            self._take_turn(mission, run, run.name, run.meta)
        if mission is None:
            return
        if run.agent and text:
            mission.said[run.agent] = text
        if moves and run.agent:
            mission.handed_over.add(run.agent)

    def _call(self, run: _Run, **details: Any) -> dict[str, Any]:
        return {
            "toolName": content.cut(run.name, content.SHORT_TEXT),
            "toolCallId": f"call-{run.id}",
            **details,
        }

    def _tool_ended(self, run: _Run, answer: Any, error: dict[str, str] | None) -> None:
        self._runs.pop(run.id)
        self._inputs.pop(run.id, None)
        mission = self._missions.get(self._root(run).id)
        if mission is None or not run.agent:
            return
        if run.called and error is None:
            self._say(mission, run.called, run.agent, answer)
        took = round((time.perf_counter() - run.started) * 1000)
        details = {"durationMs": took, "error": error, "toolOutput": None if error else answer}
        self._track("agent.tool.completed", mission, run.agent, self._call(run, **details))

    def _calls_that_never_ran(self, mission: _Mission, messages: list[Any]) -> None:
        """Models sometimes ask for a tool that does not exist. LangGraph only tells the model."""
        for message in messages:
            call = getattr(message, "tool_call_id", None)
            if call not in mission.asked:
                continue
            agent, name, given = mission.asked.pop(call)
            if getattr(message, "status", None) != "error":
                continue
            base = {
                "toolName": content.cut(name or "tool", content.SHORT_TEXT),
                "toolCallId": f"call-{uuid.uuid4()}",
            }
            reason = _plain_text(getattr(message, "content", ""))
            # A person can refuse a call too. Only this wording says that the tool does not exist.
            unknown = f"{name} is not a valid tool" in reason
            error = {"code": "unknown_tool" if unknown else "not_run", "message": reason}
            self._track("agent.tool.called", mission, agent, {**base, "toolInput": given})
            self._track("agent.tool.completed", mission, agent, {**base, "error": error})

    def _ended(self, root: _Run, error: BaseException | None) -> None:
        mission = self._missions.pop(root.id, None)
        for run_id in [key for key, run in self._runs.items() if self._root(run) is root]:
            del self._runs[run_id]
            self._inputs.pop(run_id, None)
        if mission is None:
            return
        thread = root.meta.get("thread_id")
        if mission.paused and error is None and thread is not None:
            if mission.last:
                self._track("agent.paused", mission, mission.last, {})
            self._paused[str(thread)] = mission
            if len(self._paused) > _MAX_PAUSED:
                self._paused.popitem(last=False)
            return
        if error is None:
            steps = mission.steps.get(root.id, {})
            final = steps[max(steps)].values() if steps else [mission.last]
            for agent in dict.fromkeys(final):
                if agent and mission.said.get(agent):
                    self._say(mission, agent, _USER, mission.said[agent])
        for agent in mission.agents.values():
            if error is not None and agent == mission.failed:
                self._track("agent.failed", mission, agent, {"error": _describe(error)})
            else:
                self._track("agent.completed", mission, agent, {})
        if error is None:
            self._track("mission.completed", mission, None, {})
        else:
            self._track("mission.failed", mission, None, {"error": _describe(error)})

    def _track(
        self,
        kind: str,
        mission: _Mission,
        agent: str | None,
        payload: dict[str, Any],
        receiver: str | None = None,
        **about: str | None,
    ) -> None:
        assert self._client is not None
        self._client.track(
            kind,
            agent_id=agent,
            receiver_agent_id=receiver,
            mission_id=mission.id,
            payload=payload,
            **cast(Any, about),
        )


# --- Reading what graphs contain -----------------------------------------------------------------


def _agent_id(name: str) -> str:
    """The same name gives the same id in every run, so the app can show an agent's history."""
    plain = re.sub(r"[^A-Za-z0-9._:-]+", "-", name).strip("._:-")[:100]
    if plain == name and plain != _USER:
        return plain
    digest = hashlib.sha256(name.encode("utf-8", "surrogatepass")).hexdigest()[:8]
    return f"{plain or 'agent'}-{digest}"


def _short(value: Any) -> str | None:
    return content.cut(value, content.SHORT_TEXT) if isinstance(value, str) and value else None


def _text(message: Any) -> str:
    """The words of a message, without images, reasoning or tool calls."""
    body = message.get("content") if isinstance(message, Mapping) else None
    if isinstance(message, tuple) and len(message) == 2:
        body = message[1]
    body = getattr(message, "content", body)
    if isinstance(body, str):
        return body
    if not isinstance(body, list):
        return ""
    parts = (
        part if isinstance(part, str) else part.get("text")
        for part in body
        if isinstance(part, str) or (isinstance(part, Mapping) and part.get("type") == "text")
    )
    return "\n".join(part for part in parts if part)


def _sender(message: Any) -> Any:
    if isinstance(message, tuple) and message:
        return message[0]
    if isinstance(message, Mapping):
        return message.get("role") or message.get("type")
    return getattr(message, "type", None)


def _messages(state: Any) -> list[Any]:
    found = state.get("messages") if isinstance(state, Mapping) else None
    found = getattr(state, "messages", None) if found is None else found
    if found is None:
        return []
    return found if isinstance(found, list) else [found]


def _last_answer(state: Any) -> str:
    said = _messages(state)
    return _text(said[-1]) if said and _sender(said[-1]) in ("ai", "assistant") else ""


def _request(given: Any) -> Any:
    """What the caller asked for: the last message, the answer to a pause, or the whole input."""
    resume = getattr(given, "resume", None)
    if resume is not None:
        return resume
    for message in reversed(_messages(given)):
        if isinstance(message, str):
            return message
        if _sender(message) in ("human", "user"):
            return _text(message)
    return _only_value(given)


def _only_value(given: Any) -> Any:
    """A tool with one text parameter is usually one agent asking another a question."""
    if isinstance(given, Mapping) and len(given) == 1:
        (value,) = given.values()
        return value if isinstance(value, str) else given
    return given


def _plain_text(value: Any) -> str:
    if value is None or isinstance(value, str):
        return value or ""
    return json.dumps(content.plain(value)[0], ensure_ascii=False)


_recorder = _Recorder()
_active: ContextVar[_Recorder | None] = ContextVar("missionglass", default=_recorder)
register_configure_hook(_active, inheritable=True)
