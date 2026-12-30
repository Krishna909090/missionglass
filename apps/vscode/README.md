# Missionglass: see what your AI agents are doing

Your agents talk to each other, call tools and sometimes go round in circles. Missionglass shows you all of it
live, in a tab next to your code.

![Five agents in a 3D office in VS Code. Nova, Echo and Sherlock work at their desks, and a light flies from Nova to Sherlock, because Nova has sent a message. Vega has completed its work and has a coffee in the cafeteria. Orion is idle and watches a film in the cinema. A list on the right says what just happened.](https://raw.githubusercontent.com/Krishna909090/missionglass/main/docs/images/vscode-agents-at-work.png)

_The agents in this picture are simulated. **Explore Demo** plays a similar mission in your VS Code._

- **Who is at work.** When a mission begins, its agents meet you at the table and then go to their desks. There they
  type, think, walk over to hand work on or raise a hand, and only when an event says so. Whoever has nothing to do
  has a coffee or watches a film. A list shows the same without a picture.
- **Who said what to whom.** As a network, a conversation, and a timeline you can replay.
- **Which tools they used.** How long each call took, and which ones failed.
- **Where it goes wrong.** Alerts for agents that repeat themselves, retry too often, pass work in circles,
  call a tool that does not exist, or go quiet. Each alert opens the events it is based on.
- **On your computer only.** No account, no telemetry, no cloud.

Click a mission in the office to follow it step by step:

![Four agents work on a mission in VS Code. A network shows who speaks to whom, an alert appears, and opening it shows the messages it is based on.](https://raw.githubusercontent.com/Krishna909090/missionglass/main/docs/images/vscode-demo.gif)

## Start

1. Open the folder with your agents, and choose **Missionglass** in the activity bar.
2. Choose **Set Up This Folder**. It shows what it is about to do and asks you first.
3. Your first recorded mission opens. Now add the same call to your own agents.

![The question before the setup. It lists the commands to run and the files to create, and asks whether to keep the text of messages.](https://raw.githubusercontent.com/Krishna909090/missionglass/main/docs/images/vscode-setup.png)

The setup installs the `missionglass` package, saves a project key in `.env`, keeps that file out of Git, and
runs a small example that calls no model. You can also do each step by hand with **Connect Agents**.

Only want to look around? **Explore Demo** plays a simulated mission and installs nothing.

## Watch Claude Code work

When Claude Code works in the folder you have open, Missionglass notices and offers to show it. The option also
stays in the bar at the bottom of the window and at the top of the sidebar, as **Connect Claude Code**. It shows what it is about to do and asks you first.

From then on, the office opens by itself, next to your code, when you give Claude Code a task. Claude Code and its
helpers sit at their desks and do what they report. Click the task to read all of it: what Claude Code says about each step,
the commands it runs, the files it reads and changes, what its helpers report, and alerts when it goes round in circles. A session that is
already open is included from its next step. A tab that you close stays closed until you open the folder again.

It does not show the hidden thinking of Claude Code or how many tokens it uses. To
disconnect, choose **Claude Code** in the bar at the bottom. The
[guide](https://github.com/Krishna909090/missionglass/blob/main/docs/user-guides/connect-claude-code.md) has the details.
Missionglass is not made by Anthropic.

![Claude Code has started two helpers in VS Code. Missionglass shows who asked whom, and the steps of each on a timeline.](https://raw.githubusercontent.com/Krishna909090/missionglass/main/docs/images/vscode-claude-code.png)

## Works with

| Your agents                                  | What you add                                      |
| -------------------------------------------- | ------------------------------------------------- |
| LangGraph or LangChain, Python 3.11 or later | One call. It then records every run by itself     |
| Python 3.10 or later                         | A call where agents speak, hand over or use tools |
| Node.js 20.12 or later, or TypeScript        | The same, with types included                     |
| Claude Code                                  | Nothing. One click connects the open folder       |
| Any of the frameworks below                  | A few lines that turn on OpenTelemetry            |
| Anything else                                | HTTP requests to your own computer                |

For LangGraph and LangChain, this is all of it:

```python
import missionglass.langgraph

missionglass.langgraph.connect(env_file=".env", capture_messages=True)
```

OpenAI Agents SDK, CrewAI, Pydantic AI, Google ADK, Microsoft Agent Framework, Strands Agents, LiveKit Agents and
the Vercel AI SDK can report their work with OpenTelemetry. Open **Connect Agents**, choose **Other frameworks (OpenTelemetry)**
and pick yours: it shows the lines to copy, with your key filled in. If you already send traces to another tool, you
can keep it and
[add Missionglass next to it](https://github.com/Krishna909090/missionglass/blob/main/docs/user-guides/connect-opentelemetry.md).
OpenTelemetry reports a step when it has ended, so long steps appear late.

Missionglass sees only what your code sends. Agents built directly on the OpenAI or Anthropic package need
calls of their own.

## Good to know

- **This is a preview.** It has been tested on macOS with VS Code 1.105, 1.120 and 1.151. It should also work on
  Windows, on Linux and over SSH, but nobody has tried that yet. Please report problems as
  [issues](https://github.com/Krishna909090/missionglass/issues).
- **It records while VS Code is open.** All windows share one local server, which ends about ten seconds after
  the last window closes. Once you have used Missionglass, it starts with VS Code. You can turn that off with
  `missionglass.startWithVSCode`.
- **Agents send events to port 47318.** If the port is taken, the next free one up to 47327 is used. If your
  agents stop showing up after that changed, choose **Set Up This Folder** again. It keeps your project.
- **Over SSH, in WSL or in a container,** the extension runs where your code runs, and the data is there too.

## Privacy

Missionglass has no account, telemetry or update check of its own. Its tab has no network access at all: the
extension passes requests to the local server, which only this computer can reach. A project stores metadata
only, unless you choose to keep message text. The database is not encrypted. The setup downloads the package
from npm or PyPI, with the package manager you already use.

To notice Claude Code, the extension looks at when its session files for the open folder changed. It never opens them.
Connecting adds commands to `.claude/settings.local.json` that send each step to the local server, and to nowhere
else. If you choose to show files and commands, parts of your code are stored in the database.

## Settings

| Setting                          | What it does                                                              |
| -------------------------------- | ------------------------------------------------------------------------- |
| `missionglass.startWithVSCode`   | Start recording when VS Code opens, once Missionglass has been used       |
| `missionglass.detectClaudeCode`  | Offer to show the work of Claude Code when it runs in the open folder     |
| `missionglass.openForClaudeCode` | Open the tab when Claude Code begins a task in a connected folder         |
| `missionglass.port`              | The first port to try                                                     |
| `missionglass.dataFolder`        | Keep the data in a folder of its own instead of sharing the desktop app's |

## Licence

Apache License 2.0. The licences of the included libraries are in `dist/THIRD_PARTY_LICENSES.txt`.
