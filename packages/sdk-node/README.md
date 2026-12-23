# @agentradar/sdk

Sends events from Node.js agents to AgentRadar running on your machine. It has no dependencies and
needs Node.js 20.12 or later.

```ts
import { AgentRadar } from '@agentradar/sdk';

// Reads AGENTRADAR_ENDPOINT, AGENTRADAR_PROJECT_ID and AGENTRADAR_API_KEY.
const radar = new AgentRadar({ capture: { messageContent: true } });

await radar.startMission({ goal: 'Build an e-commerce application' });
await radar.registerAgent({ id: 'architect', name: 'Architecture agent', provider: 'anthropic' });
await radar.message({ from: 'architect', to: 'developer', message: 'Please build the cart.' });

const files = await radar.tool(
  { agentId: 'developer', toolName: 'list_files', input: { path: 'src' } },
  () => listFiles('src'),
);

await radar.completeMission();
await radar.close();
```

Check a connection without sending an event: `npx agentradar-check`

## What leaves your process

- Message text, tool inputs and tool outputs are **off** until you turn them on in `capture`. The
  project in AgentRadar has its own switches, and both must be on for content to be stored.
- When content is off, the SDK sends a fingerprint in its place: a hash keyed with a random value that
  only exists in your process. It shows that two messages were equal, not what they said.
- Mission goals, agent names, roles, tool names, attributes and **error messages** are always sent.
  Do not put confidential data in them.
- Recognisable secrets are replaced before sending. This is pattern matching and can miss some.

## Failure behaviour

Recording never throws into your agent and never waits for the network. If AgentRadar is closed, up to
`bufferSize` events (2000) are held while each batch is retried `maxRetries` times (4), then dropped. `onError` hears
about every loss. Always `await radar.close()` before your program exits, or the last events are lost.
