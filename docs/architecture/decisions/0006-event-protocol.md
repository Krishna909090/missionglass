# 6. A strict event protocol

**Decision.** Version 1.0 is strict from the start:

- Handoffs have their own event, `agent.handoff`, because circular handoffs cannot be found without knowing what a handoff is.
- Goal, role, attempt, duration and token use are typed fields, so they are not hidden in attributes.
- A cost is only accepted with its source.
- Unknown fields are rejected instead of ignored.
- `monitor.alert.created` cannot be sent by clients, and alerts are stored apart from events.

**Why.** Missionglass promises to show what happened. An alert that a client could write, or a price without a
source, would weaken that.

**Cost.** Strict validation means an older app rejects events that use newer fields.
