# Architecture

Missionglass is one desktop app made of three processes, plus an SDK that runs inside your agents.

```mermaid
flowchart LR
  subgraph yours [Your program]
    agents[Agents] --> sdk[SDK]
  end
  subgraph app [Missionglass desktop app]
    main[Main process] -- starts and restarts --> backend[Backend process]
    ui[Window] -- API and WebSocket --> backend
    backend --> db[(SQLite file)]
  end
  sdk -- events over HTTP on 127.0.0.1 --> backend
  agents -- or OpenTelemetry traces --> backend
  claude[Claude Code] -- its steps, by hooks --> backend
```

The VS Code extension puts the same backend and window into the editor.
[Decision 11](decisions/0011-vscode-extension.md) explains what differs.

## The path of an event

1. The SDK removes content you did not turn on, replaces secrets, buffers the event and sends it in a batch.
2. The backend checks the project key and validates the event against the protocol.
3. The project's capture policy is applied: content is dropped, attributes are filtered, secrets are replaced.
4. The event is written to SQLite. An event id that is already known is ignored, so retries are safe.
5. Open windows receive it over the WebSocket.
6. The rules run on the mission's recent events. New findings are stored as alerts and pushed as well.

OpenTelemetry traces enter at step 2. The backend checks the key, keeps the steps of a run in memory and turns
them into events, which then go through steps 3 to 6. [Decision 12](decisions/0012-opentelemetry.md) explains how.

The steps of Claude Code enter at step 2 as well, one at a time.
[Decision 13](decisions/0013-claude-code.md) explains how.

Nothing before step 3 is written to disk or logged.

Every screen of a mission is computed from its events by one function, `buildMissionView`. Replay calls the
same function with only the first events, so replay and the live view cannot disagree.

The network screen animates the events that have just been shown: new ones while it follows a mission, and
the next one during replay. Loading a mission or jumping to a position animates nothing, because nothing
happened at that moment. [Decision 9](decisions/0009-animated-network.md) has the details. The office shows
the same events and states in 3D, see [decision 14](decisions/0014-agent-office.md).

## Identities

An identity is what a person writes about an agent: name, avatar, role, team, and the model and tools they
expect. It is stored per project under the agent id that the events carry, and it enforces nothing. A profile
puts it next to what `buildAgentHistory` reads from the events of that agent over all stored missions.
[Decision 10](decisions/0010-agent-identities.md) explains the model.

## Where things are

| Folder                       | What it does                                                            |
| ---------------------------- | ----------------------------------------------------------------------- |
| `packages/event-protocol`    | Types, limits, validation and redaction. `core.ts` has no dependencies. |
| `packages/opentelemetry`     | Turns OpenTelemetry traces into events                                  |
| `packages/claude-code`       | Turns the steps of Claude Code into events, and connects a folder       |
| `packages/mission-model`     | Turns events into agents, lines, stages, totals and agent histories     |
| `packages/monitoring-engine` | The alert rules, as pure functions                                      |
| `packages/storage`           | The `Repository` interface and its SQLite version                       |
| `packages/shared`            | Settings and API types used by the backend and the window               |
| `packages/sdk-node`          | The Node.js SDK and the `missionglass-check` command                    |
| `packages/sdk-python`        | The Python SDK. It has its own copy of the redaction rules              |
| `apps/server`                | The backend: API, ingestion, live updates and the demo                  |
| `apps/desktop/electron`      | The desktop process: window, backend supervision, network block         |
| `apps/desktop/renderer`      | The user interface                                                      |
| `apps/vscode`                | The VS Code extension, with the same server and user interface          |
| `examples/`                  | Three real agents without a model, in Node.js and in Python             |
| `website`                    | The page at missionglass.in: plain HTML, CSS and JavaScript             |
| `tests/e2e`                  | Tests that drive the desktop app                                        |
| `tests/vscode`               | Tests that drive the extension in a real VS Code                        |

## Limits

- Requests are limited to 2 MiB, 100 events, and 1,200 per minute. Traces may have 20 MiB, also after they are
  unpacked. So may a step of Claude Code, because it can hold a whole file.
- A live client that falls more than 4 MiB behind is disconnected. It reconnects and loads what it missed.
- SQLite calls are synchronous. That suits one user on one computer and would not suit a team server, which
  is why storage sits behind an interface.
