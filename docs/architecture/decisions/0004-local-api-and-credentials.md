# 4. Fastify, own port and two kinds of credentials

**Decision.** Fastify serves the API. The port is 47318. SDKs use a project key, and the window uses a token
that is created anew at every start. Every request needs one of them, even on this computer.

**Why.**

- Fastify has built-in body limits and encapsulated routes, so ingestion and the UI API can have separate
  authentication and limits.
- Port 4318 was avoided. It is the standard port of OpenTelemetry collectors, which this audience is likely
  to run already.
- Any website can send requests to a local port. Checking the `Host` and `Origin` headers and requiring a
  credential stops other pages from reading or adding data.
- A project key can only add events, so a leaked `.env` file does not expose conversations.

**Cost.** Users copy a key during setup. If the port is taken, the next free one up to 47327 is used, and
programs that have the old address in `.env` cannot connect until it is updated.
