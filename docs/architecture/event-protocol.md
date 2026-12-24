# Event protocol 1.0

An event says that one thing happened. The protocol does not depend on a provider or framework.
The schema is in [`schema.ts`](../../packages/event-protocol/src/schema.ts).

## Send events

`POST /v1/events` with `Authorization: Bearer <project key>` and 1 to 100 events:

```json
{
  "events": [
    {
      "schemaVersion": "1.0",
      "eventId": "0b9c6f0e-4c0b-4a57-9a55-2f1a5c1f6f3d",
      "eventType": "agent.message.sent",
      "occurredAt": "2026-12-23T10:15:00.000Z",
      "projectId": "my-agents-a03419",
      "missionId": "mission-001",
      "agentId": "architect",
      "receiverAgentId": "developer",
      "payload": { "message": "Please build the cart." }
    }
  ]
}
```

| Status | Meaning                                                                            |
| ------ | ---------------------------------------------------------------------------------- |
| 202    | At least one event was accepted or already known. Check `rejected` for the others. |
| 400    | The request itself is malformed.                                                   |
| 401    | The key is missing or unknown.                                                     |
| 413    | The request is larger than 2 MiB.                                                  |
| 422    | Every event was rejected.                                                          |
| 429    | Too many requests. Wait for the number of seconds in `Retry-After`.                |

The answer has `accepted`, `duplicates` and `rejected`, where each rejected entry has the event's position
and the reasons. Reasons name the field and never repeat its value. Retry on 429, 5xx and network errors;
event ids make that safe.

`GET /v1/ping` with the same key checks the connection without sending an event.

## Event types

| Type                                  | Needs                         | The agent's state becomes |
| ------------------------------------- | ----------------------------- | ------------------------- |
| `mission.started`                     | `payload.goal`                |                           |
| `mission.completed`, `mission.failed` |                               |                           |
| `agent.registered`                    | `agentId`                     | starting                  |
| `agent.started`, `agent.resumed`      | `agentId`                     | working                   |
| `agent.status.changed`                | `agentId`, `payload.status`   | the given state           |
| `agent.message.sent`                  | `agentId`, `receiverAgentId`  | communicating             |
| `agent.message.received`              | `agentId`, `receiverAgentId`  | communicating             |
| `agent.handoff`                       | `agentId`, `receiverAgentId`  | waiting                   |
| `agent.tool.called`                   | `agentId`, `payload.toolName` | working                   |
| `agent.tool.completed`                | `agentId`, `payload.toolName` | working                   |
| `agent.completed`                     | `agentId`                     | completed                 |
| `agent.failed`                        | `agentId`                     | failed                    |
| `agent.paused`                        | `agentId`                     | paused                    |

- In `agent.message.received`, `agentId` is the agent that received the message and `receiverAgentId` is the
  other party. It is a receipt: it does not count as another message.
- A failed tool call is `agent.tool.completed` with `payload.error`.
- What an agent says about its next step is `agent.status.changed` with a `payload.message`. It is shown as a note.
- A mission that a person has stopped is `mission.completed` with the `payload.error.code` `interrupted`.
- States are starting, working, thinking, communicating, waiting, idle, completed, failed, paused and unknown.
- `thinking` means that the agent waits for its model. Send it with `agent.status.changed`. It says
  nothing about what the model reasons, and Missionglass never shows it unless it was sent.
- `monitor.alert.created` is reserved. Clients cannot send it, so they cannot forge alerts.

## Payload fields

| Field                                 | Notes                                                                  |
| ------------------------------------- | ---------------------------------------------------------------------- |
| `message`                             | Content. Up to 16,000 characters.                                      |
| `toolInput`, `toolOutput`             | Content. Any JSON up to 16 KiB each.                                   |
| `goal`, `missionName`                 | Always kept                                                            |
| `agentName`, `role`, `responsibility` | Always kept                                                            |
| `toolName`, `toolCallId`              | The id links a call to its completion                                  |
| `attempt`                             | 1 for the first try, 2 for the first retry                             |
| `durationMs`                          | Measured by the sender                                                 |
| `error`                               | `code` and `message`. Always kept, so keep private data out of errors. |
| `usage`                               | `inputTokens`, `outputTokens`, `costUsd`. A cost needs `costSource`.   |
| `fingerprint`                         | Keyed hash of the content, 16 to 64 hex characters                     |
| `withheld`, `truncated`, `redactions` | What was left out, cut or replaced, so gaps are visible                |

`attributes` holds up to 32 names with text, numbers, booleans or null. Unknown fields are rejected, which
keeps data out that nobody agreed to capture. Never send a model's hidden reasoning.

## Order and time

`occurredAt` is UTC in ISO 8601 and comes from the sender's clock. Screens sort by it, and use arrival order
for equal times. Clocks on different machines can disagree, so close events from two machines may appear in
the wrong order. Late events are placed correctly and never overwrite a newer state.

## Tracing

`traceId`, `spanId`, `parentEventId` and `correlationId` are optional and link events to each other.

Missionglass also takes OpenTelemetry traces, at `POST /v1/traces`, and turns them into these events. See
[Connect agents with OpenTelemetry](../user-guides/connect-opentelemetry.md). It does not export any.
The steps of Claude Code arrive at `POST /v1/claude-code`. See
[Watch Claude Code work](../user-guides/connect-claude-code.md).

## Compatibility

Within version 1, new event types and optional fields may be added. Existing ones will not change meaning,
become required or disappear. Because unknown fields are rejected, a newer SDK needs an app at least as
new as itself. Anything that breaks this gets a new `schemaVersion`.
