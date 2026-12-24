# 12. OpenTelemetry traces become missions

**Decision.** The server takes traces at `POST /v1/traces`, the standard address for OpenTelemetry over HTTP.
The package `packages/opentelemetry` turns them into the same events that the SDKs send.

- **Traces are translated, not stored.** A mission from a trace has the same events, rules, replay and privacy
  settings as any other. No screen knows where an event came from.
- **It says only what the trace proves.** A trace holds nested steps, not messages. A message is added when the
  steps show who asked and who answered: an agent inside a tool call of another agent, a handoff, a workflow, or
  the words of one agent in the input of the next. Otherwise it is left out.
- **More steps add events and never change one.** Steps arrive when they end, inner ones first, in several
  requests and sometimes twice. What depends on a step that is still missing waits for it. The ids of
  events come from the ids of the steps, so reading a trace again gives the same events.
- **Three ways to describe agents are understood:** the GenAI conventions of OpenTelemetry, OpenInference and
  OpenLLMetry, besides the older names of the Vercel AI SDK, LangSmith and Strands Agents.
- **A run is read after half a second of silence**, because some exporters mix up the order within one moment.
- **System prompts and reasoning are left out** before anything else happens.
- **The key can be in the header `x-missionglass-key`.** Settings for exporters are often written as
  `name=value`, and `Bearer <key>` has a space that would have to be encoded there.
- **Our own decoder of Protocol Buffers.** It reads one message type, as Protocol Buffers and as JSON, in about 300 lines. The official package
  brings generated code for metrics and logs too.

**Why.** Most agent frameworks already write traces. One endpoint connects them all without a package of ours for
each, and people can keep the tool they use today.

**How it is tested.** With recordings of real runs of eight frameworks. Each is read in 80 random orders and
batches, and must give the same conversation every time.

**Cost.**

- A trace shows a step only after it has ended, so the live view lags behind the one with an SDK.
- The GenAI conventions are still changing, and each framework follows them in its own way. New versions can
  need changes here.
- Steps of runs that are going on stay in memory, with their texts: at most 200 runs, 5,000 steps per run and 64
  million characters, for an hour after the last step. A restart of the server loses what has not been read.
- No gRPC, metrics or logs. gRPC would need a second port and a large library.
