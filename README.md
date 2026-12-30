# Missionglass

See what your AI agents say to each other, which tools they use, and where a mission goes wrong.
Missionglass is a desktop app that records events from your own agents and shows them live, on your
computer, without an account.

![Four agents with names and avatars around the goal of their mission. A message travels from Sherlock, the code reviewer, to Nova, the developer, with its text shown beside the line. An alert reports that Sherlock keeps sending the same message.](docs/images/mission.png)

**Status: 0.1.0, early.** Built and tested on macOS with Apple Silicon. The Windows installer passed a full
automated run on Windows Server 2025, but nobody has tried it by hand on a PC. On Linux only the automated
tests have run. No build is signed by a registered developer.
See [known limits](#known-limits).

## What you can do

- **Watch agents live.** Agents stand around the goal of their mission. Each shows the state it last
  reported: working, thinking, waiting, completed or failed. A message travels along its line from sender to
  receiver, with its text beside it. Nothing moves unless an event says so.
- **See everyone at work.** The office shows each agent at a desk in its department, in 3D or as a list. Agents
  meet you at the table when a mission begins, type, think, walk over to hand work on, or raise a hand, and only
  when an event says so. Those with nothing to do have a coffee or watch a film.
  See [the guide](docs/user-guides/agent-office.md).
- **Follow the work.** A new stage begins each time work is handed over. The bar above the network shows
  who worked in each stage and in which order.
- **Give agents an identity.** A name, an avatar, a role, responsibilities and the model and tools you
  expect. The profile of an agent shows this next to what its runtime really reported, and its history over
  all missions: who it works with, which tools it used, where it failed.
- **Organise teams.** Group agents, link teams to projects and label a mission with the team responsible.
- **Read the conversation**, by pair of agents or as one thread, with search.
- **Step through a mission.** Replay rebuilds every state from the recorded events. It runs nothing again.
- **Get alerts with evidence** for repeated messages and tool calls, circular handoffs, repeated
  failures, excessive retries, silence and timeouts. Each is an exact rule and links to its events.
- **Decide what is kept.** Projects store metadata only until you turn on message text.

## Get the app

**Coming soon for Mac and Windows.** We want Missionglass to be truly useful for people who build AI agents
before we offer the download.

Until then you can build the early version from source with Node.js 22.18 or later and pnpm 10:

```sh
pnpm install
pnpm start      # build and open the app
```

1. Choose **Explore demo**. It plays a simulated mission in its own workspace, and the office shows the agents
   at work.
2. Choose **Connect existing agents** to create a project and get setup steps with your key filled in.

### In VS Code

The same screens also run as a tab in VS Code 1.105 or later. Install
[Missionglass from the Marketplace](https://marketplace.visualstudio.com/items?itemName=Krishna909090.missionglass-vscode),
or run:

```sh
code --install-extension Krishna909090.missionglass-vscode
```

Then choose **Set Up This Folder** in its sidebar. It installs the package, saves a project key and records a
first example, after asking you. It is a preview and has only been tried on macOS. Its
[README](apps/vscode/README.md) says how it works. To build it from source instead:

```sh
pnpm install
pnpm package:vscode
code --install-extension apps/vscode/dist-pack/missionglass.vsix
```

## Connect an agent

```ts
import { Missionglass } from 'missionglass';

const glass = new Missionglass({ capture: { messageContent: true } });

await glass.startMission({ goal: 'Build an e-commerce application' });
await glass.registerAgent({ id: 'architect', name: 'Architect', role: 'Plans the work' });
await glass.message({ from: 'architect', to: 'developer', message: 'Please build the cart.' });
await glass.completeMission();
await glass.close();
```

Or in Python:

```python
from missionglass import Missionglass

with Missionglass(capture_messages=True) as glass:
    glass.start_mission("Build an e-commerce application")
    glass.register_agent("architect", name="Architect", role="Plans the work")
    glass.message("architect", "developer", "Please build the cart.")
    glass.complete_mission()
```

Install them with `npm install missionglass` or `pip install missionglass`. The
[developer documentation](https://missionglass.in/docs/) explains every function and option. See also
[Connect a Node.js agent](docs/user-guides/connect-node-agent.md) and
[Connect a Python agent](docs/user-guides/connect-python-agent.md), or send events
[over HTTP](docs/architecture/event-protocol.md) from any other language.

### Without changing your agents

LangGraph and LangChain need [one call](packages/sdk-python/README.md#langgraph-and-langchain). OpenAI Agents SDK,
CrewAI, Pydantic AI, Google ADK, Microsoft Agent Framework, Strands Agents, LiveKit Agents and the Vercel AI SDK
can send OpenTelemetry traces, which Missionglass turns into missions:
[Connect agents with OpenTelemetry](docs/user-guides/connect-opentelemetry.md).

### Claude Code

The VS Code extension notices when Claude Code works in the open folder and shows it live after one click: commands,
files, helpers and problems. See [Watch Claude Code work](docs/user-guides/connect-claude-code.md).

## What it cannot do

- See agents you have not connected, a provider's internals, or a model's hidden reasoning.
- Pause, stop or change an agent. An identity describes an agent: it does not set its model, tools or
  instructions.
- Judge whether an agent drifts from its goal. The drift alert in the demo is a written example.

## Known limits

- Missions with more than 5,000 events show only the newest 1,000. An export has all of them.
- Alert rules look at the newest 1,000 events of a mission.
- A stall is measured from the last event received. A program that exits without ending its mission looks
  the same as a stall.
- OpenTelemetry reports a step when it has ended, so long steps appear late. Only traces over HTTP are taken: no
  gRPC, metrics or logs.
- Of Claude Code you see the steps, what it says about them, and the answers. Its hidden thinking and token counts are not
  shown.
- Search inside a mission works on loaded events. There is no search across missions yet.

## Privacy

Everything stays on your computer. The app has no telemetry, update check or crash upload, and its
window is blocked from the internet. The database is not encrypted.
[Data and privacy](docs/security/data-privacy.md) has the details.

## Code signing policy

No release is signed yet. The [code signing policy](docs/security/code-signing-policy.md) says who may approve a
signed release and how it is built.

## Documentation

- [Install the desktop app](docs/user-guides/desktop-installation.md)
- [Agents and teams](docs/user-guides/agents-and-teams.md)
- [Watch Claude Code work](docs/user-guides/connect-claude-code.md)
- [Architecture](docs/architecture/overview.md) and [decisions](docs/architecture/decisions/)
- [Threat model](docs/security/threat-model.md)

## Contributions

One person maintains this project, and it takes no code from others. Pull requests are closed to the public.
Reports of problems are welcome as [issues](https://github.com/Krishna909090/missionglass/issues).

## Licence

[Apache License 2.0](LICENSE), copyright 2026 Krishna909090 ([NOTICE](NOTICE)). The app also contains open-source libraries under their own licences, which
are listed in `THIRD_PARTY_LICENSES.txt` inside each build.
