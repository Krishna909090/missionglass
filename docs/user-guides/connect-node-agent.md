# Connect a Node.js agent

You need Node.js 20.12 or later in your agent's project. Missionglass must be open while your agents run.

**Connect agents** in the app shows these steps with your own values filled in.

## 1. Save the key

Create a project, then copy the three lines into a `.env` file next to your agent. The key is shown only until
you close Missionglass. Do not commit the file.

## 2. Install the SDK

The SDK comes with the app and is not on npm yet. The app shows the full command:

```sh
npm install "<path shown in the app>/missionglass-0.1.0.tgz"
```

## 3. Check the connection

```sh
npx missionglass-check
```

This sends no event. It prints the project's name and what the project keeps.

## 4. Record events

```ts
import { Missionglass } from 'missionglass';

const glass = new Missionglass({
  capture: { messageContent: true, toolInputs: false, toolOutputs: false },
});

await glass.startMission({ goal: 'Summarise the weekly report' });
await glass.registerAgent({ id: 'reader', name: 'Reader', role: 'Reads the report' });
await glass.registerAgent({ id: 'writer', name: 'Writer', role: 'Writes the summary' });

await glass.message({ from: 'reader', to: 'writer', message: 'Here are the key points.' });

const saved = await glass.tool(
  { agentId: 'writer', toolName: 'save_file', input: { path: 'summary.md' } },
  () => saveFile('summary.md', summary),
);

await glass.completeMission();
await glass.close();
```

Start your program with `node --env-file=.env your-agent.js`.

| To record                 | Use                                                                                      |
| ------------------------- | ---------------------------------------------------------------------------------------- |
| One agent passing work on | `glass.handoff({ from, to, message })`                                                   |
| A retry                   | `attempt: 2` in `glass.tool`                                                             |
| Token use                 | `usage: { inputTokens, outputTokens }` in `glass.message`                                |
| Waiting for a model       | `glass.setStatus('writer', 'thinking')` before the call                                  |
| Any other state           | `glass.setStatus('writer', 'waiting')`                                                   |
| The end of an agent       | `glass.completeAgent('writer')` or `glass.failAgent('writer', error)`                    |
| A failed mission          | `glass.failMission(error)`                                                               |
| Anything else             | `glass.track({ eventType, ... })`, see the [protocol](../architecture/event-protocol.md) |

If several missions run at once in one program, pass `missionId` to `message`, `handoff`, `tool` and `track`.
The default is the mission that started last.

## If messages are missing

- **"Text not captured":** turn on message text in the project's **Settings** and `messageContent` in the SDK.
  Older messages cannot be recovered.
- **No events:** run `npx missionglass-check`. The SDK never throws into your agent, so look for lines starting
  with `[missionglass]`, or pass `onError`.
- **The last events are missing:** make sure `await glass.close()` runs, also when your agent fails.
- **A finished mission is "Running":** call `completeMission` or `failMission`.

## Try the example

The source has three agents that write and test a small function without calling a model. Copy
`examples/node-multi-agent/.env.example` to `.env` in the same folder, fill it in, and run:

```sh
pnpm example            # succeeds after one review
pnpm example --loop     # gets stuck and triggers alerts
```
