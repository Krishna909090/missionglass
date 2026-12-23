# missionglass

Sends events from Node.js agents to [Missionglass](https://github.com/Krishna909090/missionglass), a desktop
app that shows what your agents do. The app has to be running on the same machine. The SDK has no
dependencies and needs Node.js 20.12 or later.

```sh
npm install missionglass
```

The examples use `import`, so your `package.json` needs `"type": "module"`:
`npm pkg set type=module`.

Create a project in the app and copy its three settings into a `.env` file. Start your program with
`node --env-file=.env your-agent.js`.

```ts
import { Missionglass } from 'missionglass';

// Reads MISSIONGLASS_ENDPOINT, MISSIONGLASS_PROJECT_ID and MISSIONGLASS_API_KEY.
const glass = new Missionglass({ capture: { messageContent: true } });

await glass.startMission({ goal: 'Build an e-commerce application' });
await glass.registerAgent({ id: 'architect', name: 'Architecture agent', provider: 'anthropic' });
await glass.message({ from: 'architect', to: 'developer', message: 'Please build the cart.' });

const files = await glass.tool(
  { agentId: 'developer', toolName: 'list_files', input: { path: 'src' } },
  () => listFiles('src'),
);

await glass.completeMission();
await glass.close();
```

Check a connection without sending an event: `npx missionglass-check`

## What leaves your process

- Message text, tool inputs and tool outputs are **off** until you turn them on in `capture`. The
  project in Missionglass has its own switches, and both must be on for content to be stored.
- When content is off, the SDK sends a fingerprint in its place: a hash keyed with a random value that
  only exists in your process. It shows that two messages were equal, not what they said.
- Mission goals, agent names, roles, tool names, attributes and **error messages** are always sent.
  Do not put confidential data in them.
- Recognisable secrets are replaced before sending. This is pattern matching and can miss some.

## Failure behaviour

Recording never throws into your agent and never waits for the network. If Missionglass is closed, up to
`bufferSize` events (2000) are held while each batch is retried `maxRetries` times (4), then dropped. `onError` hears
about every loss. Always `await glass.close()` before your program exits, or the last events are lost.
