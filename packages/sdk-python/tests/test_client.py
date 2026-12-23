from __future__ import annotations

import asyncio
import json
import os
import subprocess
import sys
import threading
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any

import pytest
from conftest import FakeApp

from missionglass import Missionglass, MissionglassError

Connect = Callable[..., Missionglass]
Errors = list[MissionglassError]


def test_records_a_mission(app: FakeApp, connect: Connect, errors: Errors) -> None:
    with connect() as glass:
        mission = glass.start_mission("G", name="N")
        event_id = glass.register_agent("a", role="R", provider="anthropic")
        glass.message("a", "b", "hi", input_tokens=1, cost_usd=0.1, cost_source="price list")
        glass.fail_agent("b", TypeError("bad"))
        glass.complete_mission()
    assert [e["eventType"] for e in app.events] == [
        "mission.started",
        "agent.registered",
        "agent.message.sent",
        "agent.failed",
        "mission.completed",
    ]
    assert {e["missionId"] for e in app.events} == {mission}
    assert app.events[0]["payload"] == {"goal": "G", "missionName": "N"}
    assert app.events[1]["eventId"] == event_id
    assert app.events[1]["payload"] == {"agentName": "a", "role": "R"}
    assert app.events[2]["payload"]["usage"] == {
        "inputTokens": 1,
        "costUsd": 0.1,
        "costSource": "price list",
    }
    assert app.events[3]["payload"]["error"] == {"code": "TypeError", "message": "bad"}
    assert app.requests[0] == ("/v1/events", "Bearer k")
    assert errors == []


def test_keeps_content_in_the_process_by_default(app: FakeApp, connect: Connect) -> None:
    with connect() as glass:
        glass.start_mission("G")
        glass.message("a", "b", "private words")
        glass.message("a", "b", "Private  words")
        with glass.tool("a", "t", input="private in") as call:
            call.output = "private out"
    assert "private" not in json.dumps(app.events).lower()
    first, second = app.events[1]["payload"], app.events[2]["payload"]
    assert first["withheld"] == ["message"]
    assert first["fingerprint"] == second["fingerprint"]
    assert app.events[4]["payload"]["withheld"] == ["toolOutput"]


def test_replaces_secrets(app: FakeApp, connect: Connect) -> None:
    with connect(capture_messages=True) as glass:
        glass.start_mission("G", attributes={"apiKey": "abc"})
        glass.message("a", "b", "key sk-abcdefghijklmnopqrstuv")
        glass.fail_agent("a", ValueError("login with password=hunter2hunter2 failed"))
    text = json.dumps(app.events)
    assert "abcdefghijkl" not in text and "hunter2" not in text and '"abc"' not in text
    assert [e["payload"]["redactions"] for e in app.events] == [1, 1, 1]


def test_limits_what_it_sends(app: FakeApp, connect: Connect) -> None:
    with connect(capture_messages=True, capture_tool_inputs=True) as glass:
        glass.start_mission("G" * 5000)
        glass.message("a", "b", "x" * 20_000)
        with glass.tool("a", "t", input="é" * 9_000):
            pass
    goal, message, call, _ = (e["payload"] for e in app.events)
    assert len(goal["goal"]) == 4000
    assert len(message["message"]) == 16_000 and message["truncated"] == ["message"]
    assert call["toolInput"] == "[TRUNCATED:size]" and call["truncated"] == ["toolInput"]


def test_unreadable_objects_never_look_repeated(app: FakeApp, connect: Connect) -> None:
    with connect() as glass:
        glass.start_mission("G")
        for _ in range(2):
            with glass.tool("a", "t", input=object()):
                pass
    prints = [e["payload"]["fingerprint"] for e in app.events if "called" in e["eventType"]]
    assert len(set(prints)) == 2


def test_copies_content_when_it_is_recorded(app: FakeApp, connect: Connect) -> None:
    with connect(capture_tool_inputs=True) as glass:
        glass.start_mission("G")
        items = [1]
        with glass.tool("a", "t", input=items):
            items.append(2)
    assert app.events[1]["payload"]["toolInput"] == [1]


def test_tool_errors_are_recorded_and_raised(app: FakeApp, connect: Connect) -> None:
    with connect() as glass:
        glass.start_mission("G")
        with pytest.raises(KeyError), glass.tool("a", "t", attempt=2):
            raise KeyError("x")
    called, completed = app.events[1]["payload"], app.events[2]["payload"]
    assert called["toolCallId"] == completed["toolCallId"]
    assert completed["attempt"] == 2 and completed["error"]["code"] == "KeyError"


def test_works_in_async_code(app: FakeApp, connect: Connect) -> None:
    async def agent(glass: Missionglass, name: str) -> None:
        mission = glass.start_mission("G", mission_id=name)
        with glass.tool(name, "t", mission_id=mission) as call:
            await asyncio.sleep(0.02)
            call.output = name

    async def main() -> None:
        async with connect() as glass:
            await asyncio.gather(agent(glass, "one"), agent(glass, "two"))

    asyncio.run(main())
    tools = [e for e in app.events if e["eventType"].startswith("agent.tool")]
    assert len(tools) == 4 and all(e["missionId"] == e["agentId"] for e in tools)
    assert all(e["payload"]["durationMs"] >= 15 for e in tools if "completed" in e["eventType"])


def test_never_raises_into_the_agent(connect: Connect, errors: Errors) -> None:
    class Broken(Exception):
        def __str__(self) -> str:
            raise RuntimeError

    glass = connect()
    assert glass.message("a", "b", "too early") is None
    glass.start_mission("G")
    glass.fail_agent("a", Broken())
    assert glass.track("agent.started", agent_id=object()) is None  # type: ignore[arg-type]
    glass.close()
    assert glass.start_agent("a") is None
    assert [e.dropped_events for e in errors] == [1, 1, 1]

    def broken(_error: MissionglassError) -> None:
        raise RuntimeError

    assert connect(on_error=broken).start_agent("a") is None


def test_many_threads(app: FakeApp, connect: Connect, errors: Errors) -> None:
    with connect() as glass:
        glass.start_mission("G")
        threads = [
            threading.Thread(target=lambda: [glass.start_agent("a") for _ in range(100)])
            for _ in range(8)
        ]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
    assert len({e["eventId"] for e in app.events}) == 801
    assert max(len(batch) for batch in app.batches) <= 100
    assert errors == []


# --- Delivery ------------------------------------------------------------------------------------


def test_tries_again_with_the_same_ids(app: FakeApp, connect: Connect, errors: Errors) -> None:
    app.answers = [(500, {}, {}), (429, {}, {"Retry-After": "0.01"})]
    with connect() as glass:
        glass.start_mission("G")
    assert len(app.batches) == 3 and app.batches[0] == app.batches[1] == app.batches[2]
    assert errors == []


def test_does_not_retry_a_wrong_key(app: FakeApp, connect: Connect, errors: Errors) -> None:
    app.answers = [(401, {}, {})]
    with connect() as glass:
        glass.start_mission("G")
    assert len(app.batches) == 1
    assert "does not know this API key" in str(errors[0]) and errors[0].dropped_events == 1


def test_reports_rejected_events(app: FakeApp, connect: Connect, errors: Errors) -> None:
    app.answers = [(202, {"rejected": [{"errors": ["missionId: bad"]}]}, {})]
    with connect() as glass:
        glass.start_mission("G")
    assert str(errors[0]) == "1 events rejected: missionId: bad"


def test_does_not_follow_redirects(app: FakeApp, connect: Connect, errors: Errors) -> None:
    app.answers = [(302, {}, {"Location": "/elsewhere"})]
    with connect() as glass:
        glass.start_mission("G")
    assert len(app.requests) == 1 and "status 302" in str(errors[0])


def test_ignores_system_proxies(
    app: FakeApp, connect: Connect, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("http_proxy", "http://127.0.0.1:9")
    monkeypatch.delenv("no_proxy", raising=False)
    with connect(max_retries=0) as glass:
        glass.start_mission("G")
    assert len(app.events) == 1


def test_drops_events_when_the_buffer_is_full(
    app: FakeApp, connect: Connect, errors: Errors
) -> None:
    app.open.clear()
    glass = connect(buffer_size=3)
    glass.start_mission("G")
    assert [bool(glass.start_agent("a")) for _ in range(5)] == [True, True, False, False, False]
    app.open.set()
    assert glass.flush(5)
    assert sum(e.dropped_events for e in errors) == 3 and len(app.events) == 3


def test_close_gives_up_after_its_time_limit(
    app: FakeApp, connect: Connect, errors: Errors
) -> None:
    app.open.clear()
    glass = connect(close_timeout=0.1)
    glass.start_mission("G")
    started = time.perf_counter()
    glass.close()
    assert time.perf_counter() - started < 1
    app.open.set()
    assert [e.dropped_events for e in errors] == [1]


def test_survives_when_the_app_is_closed(errors: Errors) -> None:
    with Missionglass(
        endpoint="http://127.0.0.1:9", project_id="p", api_key="k", max_retries=1,
        on_error=errors.append,
    ) as glass:  # fmt: skip
        glass.start_mission("G")
    assert "cannot reach Missionglass" in str(errors[0]) and errors[0].dropped_events == 1


def test_a_program_that_forgets_to_close(app: FakeApp) -> None:
    program = (
        "from missionglass import Missionglass\n"
        f"glass = Missionglass(endpoint={app.endpoint!r}, project_id='p', api_key='k')\n"
        "glass.start_mission('G')\n"
    )
    subprocess.run([sys.executable, "-c", program], check=True, timeout=20)
    assert len(app.events) == 1


@pytest.mark.skipif(not hasattr(os, "fork"), reason="needs fork")
def test_forked_processes(app: FakeApp) -> None:
    program = (
        "import os\n"
        "from missionglass import Missionglass\n"
        f"glass = Missionglass(endpoint={app.endpoint!r}, project_id='p', api_key='k')\n"
        "glass.start_mission('G', mission_id='m')\n"
        "child = os.fork()\n"
        "glass.start_agent('parent' if child else 'child')\n"
        "glass.close()\n"
        "if child: os.waitpid(child, 0)\n"
        "else: os._exit(0)\n"
    )
    subprocess.run([sys.executable, "-W", "ignore", "-c", program], check=True, timeout=20)
    assert sorted(e.get("agentId", "") for e in app.events) == ["", "child", "parent"]


# --- Setup ---------------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("options", "message"),
    [
        ({"project_id": ""}, "MISSIONGLASS_PROJECT_ID"),
        ({"api_key": ""}, "MISSIONGLASS_API_KEY"),
        ({"api_key": "k\n"}, "characters"),
        ({"endpoint": "hello"}, "not a web address"),
        ({"endpoint": "http://127.0.0.1:x"}, "not a web address"),
        ({"endpoint": "http://example.com"}, "https"),
        ({"endpoint": "http://127.0.0.1.example.com"}, "https"),
        ({"env_file": "missing.env"}, "Cannot read"),
    ],
)
def test_explains_wrong_settings(options: dict[str, Any], message: str) -> None:
    with pytest.raises(MissionglassError, match=message):
        Missionglass(**{"project_id": "p", "api_key": "k", **options})


def test_reads_settings(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    file = tmp_path / ".env"
    file.write_text(
        "# comment\nexport MISSIONGLASS_PROJECT_ID='from file'\n"
        "MISSIONGLASS_API_KEY=k  # mine\nMISSIONGLASS_ENDPOINT=\nOTHER=1\n"
    )
    glass = Missionglass(env_file=file)
    assert (glass.project_id, glass.endpoint) == ("from file", "http://127.0.0.1:47318")
    monkeypatch.setenv("MISSIONGLASS_PROJECT_ID", "from environment")
    monkeypatch.setenv("MISSIONGLASS_ENDPOINT", "http://[::1]:5/path")
    glass = Missionglass(env_file=file)
    assert (glass.project_id, glass.endpoint) == ("from environment", "http://[::1]:5")


def test_ping(app: FakeApp, connect: Connect) -> None:
    assert connect().ping()["projectName"] == "Test"
    with pytest.raises(MissionglassError, match="belongs to project"):
        connect(project_id="other").ping()
    app.ping = (401, {})
    with pytest.raises(MissionglassError, match="does not know"):
        connect().ping()
    app.ping = (200, "hello")
    with pytest.raises(MissionglassError, match="Something else"):
        connect().ping()
    with pytest.raises(MissionglassError, match="Is the app open"):
        connect(endpoint="http://127.0.0.1:9").ping()


def test_check_command(app: FakeApp, tmp_path: Path) -> None:
    def check() -> subprocess.CompletedProcess[str]:
        command = [sys.executable, "-m", "missionglass"]
        return subprocess.run(command, cwd=tmp_path, capture_output=True, text=True, timeout=20)

    missing = check()
    assert missing.returncode == 1 and "MISSIONGLASS_PROJECT_ID" in missing.stderr
    (tmp_path / ".env").write_text(
        f"MISSIONGLASS_ENDPOINT={app.endpoint}\nMISSIONGLASS_PROJECT_ID=p\nMISSIONGLASS_API_KEY=k\n"
    )
    done = check()
    assert done.returncode == 0 and 'Connected to "Test"' in done.stdout
    assert app.events == []
