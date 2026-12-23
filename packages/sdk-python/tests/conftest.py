from __future__ import annotations

import json
import threading
from collections.abc import Callable, Iterator
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

import pytest

from missionglass import Missionglass, MissionglassError


class FakeApp:
    """Stands in for the desktop app: keeps what it gets and answers as it is told."""

    def __init__(self) -> None:
        self.batches: list[list[dict[str, Any]]] = []
        self.answers: list[tuple[int, dict[str, Any], dict[str, str]]] = []
        self.ping: tuple[int, Any] = (200, {"ok": True, "projectId": "p", "projectName": "Test"})
        self.open = threading.Event()
        self.open.set()
        self.requests: list[tuple[str, str | None]] = []
        app = self

        class Handler(BaseHTTPRequestHandler):
            def _answer(self, status: int, body: Any, headers: dict[str, str]) -> None:
                data = json.dumps(body).encode()
                self.send_response(status)
                for name, value in headers.items():
                    self.send_header(name, value)
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def do_GET(self) -> None:
                app.requests.append((self.path, self.headers.get("Authorization")))
                self._answer(*app.ping, {})

            def do_POST(self) -> None:
                app.requests.append((self.path, self.headers.get("Authorization")))
                body = self.rfile.read(int(self.headers["Content-Length"]))
                app.open.wait(10)
                app.batches.append(json.loads(body)["events"])
                answer = app.answers.pop(0) if app.answers else (202, {"rejected": []}, {})
                try:
                    self._answer(*answer)
                except OSError:
                    pass  # The client gave up waiting.

            def log_message(self, *_args: Any) -> None:
                pass

        self._server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self._server.daemon_threads = True
        self.endpoint = f"http://127.0.0.1:{self._server.server_address[1]}"
        threading.Thread(target=self._server.serve_forever, args=(0.01,), daemon=True).start()

    @property
    def events(self) -> list[dict[str, Any]]:
        return [event for batch in self.batches for event in batch]

    def stop(self) -> None:
        self.open.set()
        self._server.shutdown()
        self._server.server_close()


@pytest.fixture(autouse=True)
def _no_settings(monkeypatch: pytest.MonkeyPatch) -> None:
    for name in ("ENDPOINT", "PROJECT_ID", "API_KEY"):
        monkeypatch.delenv(f"MISSIONGLASS_{name}", raising=False)


@pytest.fixture
def app() -> Iterator[FakeApp]:
    fake = FakeApp()
    yield fake
    fake.stop()


@pytest.fixture
def errors() -> list[MissionglassError]:
    return []


@pytest.fixture
def connect(app: FakeApp, errors: list[MissionglassError]) -> Iterator[Callable[..., Missionglass]]:
    clients = []

    def make(**options: Any) -> Missionglass:
        settings = {"endpoint": app.endpoint, "project_id": "p", "api_key": "k", **options}
        clients.append(Missionglass(**{"on_error": errors.append, "flush_interval": 0, **settings}))
        return clients[-1]

    yield make
    app.open.set()
    for client in clients:
        client.close()
