from __future__ import annotations

import atexit
import hashlib
import hmac
import http.client
import json
import logging
import math
import os
import random
import secrets
import threading
import time
import urllib.error
import urllib.request
import uuid
import weakref
from collections import deque
from collections.abc import Callable, Mapping
from datetime import datetime, timezone
from pathlib import Path
from types import TracebackType
from typing import Any, Literal
from urllib.parse import urlsplit

from . import _content as content

AgentState = Literal[
    "starting",
    "working",
    "thinking",
    "communicating",
    "waiting",
    "idle",
    "completed",
    "failed",
    "paused",
    "unknown",
]
DEFAULT_ENDPOINT = "http://127.0.0.1:47318"

_LOOPBACK = {"127.0.0.1", "localhost", "::1"}
_BATCH_SIZE = 100
_MAX_REQUEST_BYTES = 1_000_000
_CONTENT_FIELDS = ("message", "toolInput", "toolOutput")
#: The longest an exiting program waits when close() was never called.
_EXIT_TIMEOUT = 2.0
_log = logging.getLogger("missionglass")


class MissionglassError(Exception):
    """A setup problem, or a report about events that were lost."""

    def __init__(self, message: str, dropped_events: int = 0) -> None:
        super().__init__(message)
        self.dropped_events = dropped_events
        """How many events were lost, 0 if none."""


class _NoRedirects(urllib.request.HTTPRedirectHandler):
    """A redirect could carry the key and the events to another host."""

    def redirect_request(self, *_args: Any, **_kwargs: Any) -> None:
        return None


class Missionglass:
    """Records what agents do and sends it to Missionglass in the background.

    Recording only adds to a buffer. It is quick, never raises into the agent, and can be used from
    several threads and from ``async`` code.
    """

    def __init__(
        self,
        *,
        endpoint: str | None = None,
        project_id: str | None = None,
        api_key: str | None = None,
        env_file: str | os.PathLike[str] | None = None,
        capture_messages: bool = False,
        capture_tool_inputs: bool = False,
        capture_tool_outputs: bool = False,
        redact_secrets: bool = True,
        buffer_size: int = 2000,
        flush_interval: float = 0.25,
        timeout: float = 3.0,
        max_retries: int = 4,
        close_timeout: float = 5.0,
        on_error: Callable[[MissionglassError], object] | None = None,
    ) -> None:
        """
        :param endpoint: Defaults to MISSIONGLASS_ENDPOINT, then the app's usual address.
        :param project_id: Defaults to MISSIONGLASS_PROJECT_ID.
        :param api_key: Defaults to MISSIONGLASS_API_KEY. Keep it out of source code.
        :param env_file: Reads the three settings from this file where the environment lacks them.
        :param capture_messages: Send message text. Off by default, like the other two.
        :param redact_secrets: Replace recognisable secrets before sending.
        :param buffer_size: Events held while the app cannot be reached. Later ones are dropped.
        :param timeout: Seconds one request may take.
        :param max_retries: Tries after the first one, before a batch is dropped.
        :param close_timeout: The longest close() waits for undelivered events, in seconds.
        :param on_error: Told about lost or rejected events. Logs a warning by default.
        """
        settings = _read_env_file(Path(env_file)) if env_file is not None else {}

        def setting(given: str | None, name: str) -> str | None:
            # An empty line in a settings file means the value is missing.
            return given or os.environ.get(name) or settings.get(name) or None

        project = setting(project_id, "MISSIONGLASS_PROJECT_ID")
        key = setting(api_key, "MISSIONGLASS_API_KEY")
        if not project:
            raise MissionglassError("Set project_id or MISSIONGLASS_PROJECT_ID")
        if not key:
            raise MissionglassError("Set api_key or MISSIONGLASS_API_KEY")
        if not (key.isascii() and key.isprintable()):
            raise MissionglassError("MISSIONGLASS_API_KEY has characters that no key contains")
        self.project_id = project
        self.endpoint = _origin(setting(endpoint, "MISSIONGLASS_ENDPOINT") or DEFAULT_ENDPOINT)
        self._api_key = key
        self._capture = {
            "message": capture_messages,
            "toolInput": capture_tool_inputs,
            "toolOutput": capture_tool_outputs,
        }
        self._redact = redact_secrets
        self._buffer_size = buffer_size
        self._flush_interval = flush_interval
        self._timeout = timeout
        self._max_retries = max_retries
        self._close_timeout = close_timeout
        self._on_error = on_error or (lambda error: _log.warning("%s", error))
        # Random per process, so fingerprints cannot be matched against guessed text.
        self._salt = secrets.token_bytes(32)
        # A system proxy must never see a request that is meant for this machine.
        self._opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), _NoRedirects())
        self._mission: str | None = None
        self._reset()
        _exit_and_fork_hooks(self)

    def _reset(self) -> None:
        self._changed = threading.Condition()
        self._buffer: deque[str] = deque()
        self._worker: threading.Thread | None = None
        self._abandoned = threading.Event()
        self._sending = False
        self._urgent = 0
        self._overflow = 0
        self._closed = False

    # --- What happens ----------------------------------------------------------------------------

    def start_mission(
        self,
        goal: str,
        *,
        name: str | None = None,
        mission_id: str | None = None,
        attributes: Mapping[str, Any] | None = None,
    ) -> str:
        """Starts a mission and makes it the default for later events. Returns its id."""
        mission = mission_id or f"mission-{uuid.uuid4()}"
        self._mission = mission
        self.track(
            "mission.started",
            mission_id=mission,
            payload={"goal": goal, "missionName": name},
            attributes=attributes,
        )
        return mission

    def complete_mission(self, *, mission_id: str | None = None) -> str | None:
        return self.track("mission.completed", mission_id=mission_id)

    def fail_mission(self, error: object, *, mission_id: str | None = None) -> str | None:
        return self.track(
            "mission.failed", mission_id=mission_id, payload={"error": _describe(error)}
        )

    def register_agent(
        self,
        agent_id: str,
        *,
        name: str | None = None,
        role: str | None = None,
        responsibility: str | None = None,
        provider: str | None = None,
        framework: str | None = None,
        model: str | None = None,
        mission_id: str | None = None,
        attributes: Mapping[str, Any] | None = None,
    ) -> str | None:
        return self.track(
            "agent.registered",
            agent_id=agent_id,
            mission_id=mission_id,
            provider=provider,
            framework=framework,
            model=model,
            attributes=attributes,
            payload={
                "agentName": name or agent_id,
                "role": role,
                "responsibility": responsibility,
            },
        )

    def start_agent(self, agent_id: str, *, mission_id: str | None = None) -> str | None:
        return self.track("agent.started", agent_id=agent_id, mission_id=mission_id)

    def complete_agent(self, agent_id: str, *, mission_id: str | None = None) -> str | None:
        return self.track("agent.completed", agent_id=agent_id, mission_id=mission_id)

    def fail_agent(
        self, agent_id: str, error: object, *, mission_id: str | None = None
    ) -> str | None:
        return self.track(
            "agent.failed",
            agent_id=agent_id,
            mission_id=mission_id,
            payload={"error": _describe(error)},
        )

    def set_status(
        self, agent_id: str, status: AgentState, *, mission_id: str | None = None
    ) -> str | None:
        """Reports a state, for example "thinking" before a call to a model."""
        return self.track(
            "agent.status.changed",
            agent_id=agent_id,
            mission_id=mission_id,
            payload={"status": status},
        )

    def message(
        self,
        sender: str,
        receiver: str,
        text: str,
        *,
        input_tokens: int | None = None,
        output_tokens: int | None = None,
        cost_usd: float | None = None,
        cost_source: str | None = None,
        provider: str | None = None,
        model: str | None = None,
        correlation_id: str | None = None,
        mission_id: str | None = None,
    ) -> str | None:
        """Records that one agent sent another a message. A cost needs its source."""
        usage = {
            "inputTokens": input_tokens,
            "outputTokens": output_tokens,
            "costUsd": cost_usd,
            "costSource": cost_source,
        }
        return self.track(
            "agent.message.sent",
            agent_id=sender,
            receiver_agent_id=receiver,
            mission_id=mission_id,
            provider=provider,
            model=model,
            correlation_id=correlation_id,
            payload={"message": text, "usage": _given(usage) or None},
        )

    def handoff(
        self,
        sender: str,
        receiver: str,
        text: str,
        *,
        correlation_id: str | None = None,
        mission_id: str | None = None,
    ) -> str | None:
        """Records that one agent passed its work to another."""
        return self.track(
            "agent.handoff",
            agent_id=sender,
            receiver_agent_id=receiver,
            mission_id=mission_id,
            correlation_id=correlation_id,
            payload={"message": text},
        )

    def tool(
        self,
        agent_id: str,
        tool_name: str,
        *,
        input: Any = None,
        attempt: int = 1,
        mission_id: str | None = None,
    ) -> ToolCall:
        """Records a tool call, its duration and its outcome. Errors are raised again.

        ::

            with glass.tool("writer", "search", input=query) as call:
                call.output = search(query)

        It works the same around ``await`` in async code.
        """
        return ToolCall(self, agent_id, tool_name, input, attempt, mission_id or self._mission)

    def track(
        self,
        event_type: str,
        *,
        agent_id: str | None = None,
        receiver_agent_id: str | None = None,
        payload: Mapping[str, Any] | None = None,
        attributes: Mapping[str, Any] | None = None,
        mission_id: str | None = None,
        event_id: str | None = None,
        occurred_at: datetime | None = None,
        correlation_id: str | None = None,
        trace_id: str | None = None,
        span_id: str | None = None,
        parent_event_id: str | None = None,
        provider: str | None = None,
        framework: str | None = None,
        model: str | None = None,
    ) -> str | None:
        """Records any event of the protocol. Payload fields have the names of the protocol.

        Returns the event id, or None if the event was dropped. It never raises.
        """
        try:
            mission = mission_id or self._mission
            if self._closed:
                raise MissionglassError("Event dropped: this client is closed", 1)
            if not mission:
                raise MissionglassError(
                    "Event dropped: call start_mission first or pass mission_id", 1
                )
            event = _given(
                {
                    "agentId": agent_id,
                    "receiverAgentId": receiver_agent_id,
                    "correlationId": correlation_id,
                    "traceId": trace_id,
                    "spanId": span_id,
                    "parentEventId": parent_event_id,
                    "provider": provider,
                    "framework": framework,
                    "model": model,
                    "schemaVersion": "1.0",
                    "eventId": event_id or str(uuid.uuid4()),
                    "eventType": event_type,
                    "occurredAt": _timestamp(occurred_at),
                    "projectId": self.project_id,
                    "missionId": mission,
                }
            )
            self._add_details(event, payload, attributes)
            line = json.dumps(event, separators=(",", ":"), allow_nan=False)
        except MissionglassError as error:
            self._report(error)
            return None
        except Exception as error:
            self._report(MissionglassError(f"Event dropped: {error}", 1))
            return None

        problem = None
        with self._changed:
            if len(self._buffer) >= self._buffer_size:
                self._overflow += 1
                if self._overflow == 1:
                    problem = (
                        f"Buffer is full ({self._buffer_size} events). Dropping new events until "
                        "Missionglass can be reached"
                    )
            else:
                try:
                    self._ensure_worker()
                    self._buffer.append(line)
                    self._changed.notify_all()
                    return str(event["eventId"])
                except RuntimeError:
                    problem = "Event dropped: the program is ending"
        if problem:
            self._report(MissionglassError(problem, 1))
        return None

    # --- Connection ------------------------------------------------------------------------------

    def ping(self) -> dict[str, Any]:
        """Checks the address, the key and the project. Unlike recording, this raises."""
        try:
            status, _, body = self._request("/v1/ping")
        except (OSError, http.client.HTTPException):
            raise MissionglassError(
                f"Cannot reach Missionglass at {self.endpoint}. Is the app open?"
            ) from None
        if status == 401:
            raise MissionglassError("Missionglass does not know this API key")
        if status != 200:
            raise MissionglassError(f"Missionglass answered with status {status}")
        try:
            result: dict[str, Any] = json.loads(body)
            project = result["projectId"]
        except (ValueError, KeyError, TypeError):
            raise MissionglassError(
                f"Something else than Missionglass answers at {self.endpoint}"
            ) from None
        if project != self.project_id:
            raise MissionglassError(
                f'This key belongs to project "{project}", not "{self.project_id}"'
            )
        return result

    def flush(self, timeout: float | None = None) -> bool:
        """Waits until everything recorded so far was delivered or given up on.

        Returns False if that took longer than ``timeout`` seconds. In async code, use
        ``await asyncio.to_thread(glass.flush)``, because it blocks.
        """
        if threading.current_thread() is self._worker:
            return False
        with self._changed:
            self._urgent += 1
            self._changed.notify_all()
            try:
                return self._changed.wait_for(
                    lambda: not self._buffer and not self._sending, timeout
                )
            finally:
                self._urgent -= 1

    def close(self) -> None:
        """Stops accepting events and delivers the rest, for at most close_timeout seconds."""
        self._close(self._close_timeout)

    def _close(self, timeout: float) -> None:
        with self._changed:
            if self._closed:
                return
            self._closed = True
        if self.flush(timeout):
            return
        self._abandoned.set()
        with self._changed:
            lost = len(self._buffer)
            self._buffer.clear()
            self._changed.notify_all()
        if lost:
            self._report(MissionglassError(f"Closed with {lost} events undelivered", lost))

    def __enter__(self) -> Missionglass:
        return self

    def __exit__(self, *_exception: object) -> None:
        self.close()

    async def __aenter__(self) -> Missionglass:
        return self

    async def __aexit__(self, *_exception: object) -> None:
        import asyncio

        # Delivery waits for the network, which must not stop the event loop.
        await asyncio.to_thread(self.close)

    # --- Inside ----------------------------------------------------------------------------------

    def _add_details(
        self,
        event: dict[str, Any],
        given: Mapping[str, Any] | None,
        attributes: Mapping[str, Any] | None,
    ) -> None:
        payload = _given(dict(given or {}))
        redactions = 0

        def clean(value: Any) -> Any:
            nonlocal redactions
            value, _ = content.plain(value)
            if self._redact:
                value, found = content.redact_value(value)
                redactions += found
            return value

        source = payload.get("message", payload.get("toolInput"))
        if source is not None and "fingerprint" not in payload:
            copy, complete = content.plain(source)
            same = content.fingerprint_text(copy).encode("utf-8", "surrogatepass")
            digest = hmac.new(self._salt, same, hashlib.sha256).hexdigest()
            # Two objects that cannot be read may differ, so they must not look like a repetition.
            payload["fingerprint"] = digest[:32] if complete else secrets.token_hex(16)

        withheld = list(payload.pop("withheld", []))
        truncated = list(payload.pop("truncated", []))
        for field in _CONTENT_FIELDS:
            if field not in payload:
                continue
            if not self._capture[field]:
                del payload[field]
                withheld.append(field)
                continue
            value = clean(payload[field])
            if field == "message":
                text = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)
                payload[field] = content.cut(text, content.MESSAGE_LENGTH)
                if payload[field] != text:
                    truncated.append(field)
            elif content.json_bytes(value) > content.TOOL_PAYLOAD_BYTES:
                payload[field] = "[TRUNCATED:size]"
                truncated.append(field)
            else:
                payload[field] = value
        if withheld:
            payload["withheld"] = sorted(set(withheld))
        if truncated:
            payload["truncated"] = sorted(set(truncated))
        if "goal" in payload:
            payload["goal"] = content.cut(str(clean(payload["goal"])), content.GOAL_LENGTH)
        if "error" in payload:
            error = clean(payload["error"])
            if not isinstance(error, dict):
                error = {"message": error}
            limits = (("code", content.SHORT_TEXT), ("message", content.ERROR_LENGTH))
            payload["error"] = {
                key: content.cut(str(error[key]), length)
                for key, length in limits
                if error.get(key)
            }
        if attributes:
            event["attributes"] = clean(dict(attributes))
        if redactions:
            payload["redactions"] = redactions
        if payload:
            event["payload"] = {
                key: value if key in _CONTENT_FIELDS else content.plain(value)[0]
                for key, value in payload.items()
            }

    def _ensure_worker(self) -> None:
        if self._worker is None or not self._worker.is_alive():
            # A daemon, because recording events should not keep the program alive.
            self._worker = threading.Thread(target=self._work, name="missionglass", daemon=True)
            self._worker.start()

    def _work(self) -> None:
        while True:
            with self._changed:
                self._changed.wait_for(lambda: self._buffer or self._closed)
                if not self._buffer:
                    return
                # A short pause lets one request carry several events.
                self._changed.wait_for(
                    lambda: self._urgent or self._closed or len(self._buffer) >= _BATCH_SIZE,
                    self._flush_interval,
                )
                batch = self._next_batch()
                if not batch:
                    continue
                self._sending = True
            try:
                failure = self._deliver('{"events":[' + ",".join(batch) + "]}")
            except Exception as error:
                failure = str(error) or type(error).__name__
            if self._abandoned.is_set():
                # close() has already reported these events as lost.
                with self._changed:
                    self._sending = False
                    self._changed.notify_all()
                return
            if failure:
                self._report(
                    MissionglassError(f"{len(batch)} events dropped: {failure}", len(batch))
                )
            with self._changed:
                for _ in range(min(len(batch), len(self._buffer))):
                    self._buffer.popleft()
                missed, self._overflow = self._overflow, 0
            if missed:
                self._report(
                    MissionglassError(
                        f"{missed} events were dropped while the buffer was full", missed - 1
                    )
                )
            with self._changed:
                self._sending = False
                self._changed.notify_all()

    def _next_batch(self) -> list[str]:
        batch: list[str] = []
        size = 0
        for line in self._buffer:
            size += len(line)
            if len(batch) == _BATCH_SIZE or (batch and size > _MAX_REQUEST_BYTES):
                break
            batch.append(line)
        return batch

    def _deliver(self, body: str) -> str | None:
        """Retries are safe, because the server ignores event ids it has already seen."""
        attempt = 0
        while True:
            again, reason, wait = self._send(body)
            if reason is None:
                return None
            if not again or attempt >= self._max_retries or self._abandoned.is_set():
                return reason
            backoff = min(0.2 * 2**attempt, 5.0) * (0.5 + random.random() / 2)
            self._abandoned.wait(wait if wait is not None else backoff)
            attempt += 1

    def _send(self, body: str) -> tuple[bool, str | None, float | None]:
        """Returns whether to try again, what went wrong, and how long the server asks to wait."""
        try:
            status, retry_after, answer = self._request("/v1/events", body.encode())
        except Exception:
            return True, f"cannot reach Missionglass at {self.endpoint}", None
        if status == 429:
            return True, "Missionglass is receiving too many requests", _seconds(retry_after)
        if status >= 500:
            return True, f"Missionglass answered with status {status}", None
        if status in (202, 422):
            rejected = _rejected(answer)
            if rejected:
                reasons = "; ".join(str(e) for e in rejected[0].get("errors", []))
                self._report(
                    MissionglassError(f"{len(rejected)} events rejected: {reasons}", len(rejected))
                )
            return False, None, None
        if status == 401:
            return False, "Missionglass does not know this API key", None
        return False, f"Missionglass answered with status {status}", None

    def _request(self, path: str, body: bytes | None = None) -> tuple[int, str | None, bytes]:
        headers = {"Authorization": f"Bearer {self._api_key}"}
        if body is not None:
            headers["Content-Type"] = "application/json"
        request = urllib.request.Request(self.endpoint + path, data=body, headers=headers)
        try:
            with self._opener.open(request, timeout=self._timeout) as response:
                return response.status, response.headers.get("Retry-After"), response.read()
        except urllib.error.HTTPError as error:
            with error:
                return error.code, error.headers.get("Retry-After"), error.read()

    def _report(self, error: MissionglassError) -> None:
        try:
            self._on_error(error)
        except Exception:
            # A broken error handler must not break the agent either.
            pass


class ToolCall:
    """One call of a tool, recorded while its ``with`` block runs. See Missionglass.tool()."""

    def __init__(
        self,
        client: Missionglass,
        agent_id: str,
        tool_name: str,
        input: Any,
        attempt: int,
        mission_id: str | None,
    ) -> None:
        self.output: Any = None
        """Set this to what the tool returned."""
        self._client = client
        self._agent_id = agent_id
        self._mission_id = mission_id
        self._input = input
        self._started = 0.0
        self._base = {
            "toolName": tool_name,
            "toolCallId": f"call-{uuid.uuid4()}",
            "attempt": attempt,
        }

    def __enter__(self) -> ToolCall:
        self._track("agent.tool.called", {"toolInput": self._input})
        self._started = time.perf_counter()
        return self

    def __exit__(
        self,
        _type: type[BaseException] | None,
        error: BaseException | None,
        _traceback: TracebackType | None,
    ) -> None:
        duration = round((time.perf_counter() - self._started) * 1000)
        outcome = {"toolOutput": self.output} if error is None else {"error": _describe(error)}
        self._track("agent.tool.completed", {"durationMs": duration, **outcome})

    def _track(self, event_type: str, payload: dict[str, Any]) -> None:
        self._client.track(
            event_type,
            agent_id=self._agent_id,
            mission_id=self._mission_id,
            payload={**self._base, **payload},
        )


def _given(values: dict[str, Any]) -> dict[str, Any]:
    return {key: value for key, value in values.items() if value is not None}


def _describe(error: object) -> dict[str, str]:
    try:
        message = str(error)
    except Exception:
        message = "This error has no readable text"
    if not isinstance(error, BaseException):
        return {"message": message}
    code = getattr(error, "code", None)
    known = isinstance(code, (str, int)) and not isinstance(code, bool)
    return {"code": str(code) if known else type(error).__name__, "message": message}


def _timestamp(moment: datetime | None) -> str:
    moment = (moment or datetime.now(timezone.utc)).astimezone(timezone.utc)
    return moment.isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _seconds(header: str | None) -> float | None:
    try:
        seconds = float(header or "")
    except ValueError:
        return None
    return min(seconds, 60.0) if math.isfinite(seconds) and seconds > 0 else None


def _rejected(answer: bytes) -> list[dict[str, Any]]:
    try:
        return list(json.loads(answer).get("rejected") or [])
    except (ValueError, AttributeError, TypeError):
        return []


def _origin(endpoint: str) -> str:
    try:
        url = urlsplit(endpoint)
        host, port = url.hostname, url.port
    except ValueError:
        host = port = None
    if not host or url.scheme not in ("http", "https"):
        raise MissionglassError(f'MISSIONGLASS_ENDPOINT is not a web address: "{endpoint}"')
    if url.scheme != "https" and host not in _LOOPBACK:
        raise MissionglassError("Use https for an endpoint that is not on this machine")
    shown = f"[{host}]" if ":" in host else host
    return f"{url.scheme}://{shown}" + (f":{port}" if port else "")


def _read_env_file(path: Path) -> dict[str, str]:
    """Reads NAME=value lines. Only the settings of Missionglass are looked at."""
    try:
        lines = path.read_text(encoding="utf-8-sig").splitlines()
    except OSError as error:
        raise MissionglassError(f"Cannot read {path}: {error.strerror}") from None
    found = {}
    for line in lines:
        name, equals, value = line.strip().removeprefix("export ").partition("=")
        if equals and name.strip().startswith("MISSIONGLASS_"):
            value = value.strip()
            if len(value) > 1 and value[0] == value[-1] and value[0] in "\"'":
                value = value[1:-1]
            else:
                value = value.split(" #")[0].rstrip()
            found[name.strip()] = value
    return found


_clients: weakref.WeakSet[Missionglass] = weakref.WeakSet()


def _exit_and_fork_hooks(client: Missionglass) -> None:
    _clients.add(client)


@atexit.register
def _close_all() -> None:
    for client in list(_clients):
        client._close(min(client._close_timeout, _EXIT_TIMEOUT))


def _after_fork() -> None:
    # A forked process has neither the sending thread nor a usable lock. The parent sends what was
    # recorded before, so the child starts with an empty buffer.
    for client in list(_clients):
        closed = client._closed
        client._reset()
        client._closed = closed


if hasattr(os, "register_at_fork"):
    os.register_at_fork(after_in_child=_after_fork)
