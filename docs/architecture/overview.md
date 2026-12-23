# Architecture

AgentRadar is one desktop app made of three processes, plus an SDK that runs inside your agents.

```mermaid
flowchart LR
  subgraph yours [Your program]
    agents[Agents] --> sdk[SDK]
  end
  subgraph app [AgentRadar desktop app]
    main[Main process] -- starts and restarts --> backend[Backend process]
    ui[Window] -- API and WebSocket --> backend
    backend --> db[(SQLite file)]
  end
  sdk -- events over HTTP on 127.0.0.1 --> backend
```

## The path of an event

1. The SDK removes content you did not turn on, replaces secrets, buffers the event and sends it in a batch.
2. The backend checks the project key and validates the event against the protocol.
3. The project's capture policy is applied: content is dropped, attributes are filtered, secrets are replaced.
4. The event is written to SQLite. An event id that is already known is ignored, so retries are safe.
5. Open windows receive it over the WebSocket.
6. The rules run on the mission's recent events. New findings are stored as alerts and pushed as well.

Nothing before step 3 is written to disk or logged.

Every screen of a mission is computed from its events by one function, `buildMissionView`. Replay calls the
same function with only the first events, so replay and the live view cannot disagree.

## Where things are

| Folder                       | What it does                                                            |
| ---------------------------- | ----------------------------------------------------------------------- |
| `packages/event-protocol`    | Types, limits, validation and redaction. `core.ts` has no dependencies. |
| `packages/mission-model`     | Turns a list of events into agents, lines and totals                    |
| `packages/monitoring-engine` | The alert rules, as pure functions                                      |
| `packages/storage`           | The `Repository` interface and its SQLite version                       |
| `packages/shared`            | Settings and API types used by the backend and the window               |
| `packages/sdk-node`          | The Node.js SDK and the `agentradar-check` command                      |
| `apps/server`                | The backend: API, ingestion, live updates and the demo                  |
| `apps/desktop/electron`      | The desktop process: window, backend supervision, network block         |
| `apps/desktop/renderer`      | The user interface                                                      |
| `examples/node-multi-agent`  | Three real agents without a model                                       |
| `tests/e2e`                  | Tests that drive the desktop app                                        |

## Limits

- Requests are limited to 2 MiB, 100 events, and 1,200 per minute.
- A live client that falls more than 4 MiB behind is disconnected. It reconnects and loads what it missed.
- SQLite calls are synchronous. That suits one user on one computer and would not suit a team server, which
  is why storage sits behind an interface.
