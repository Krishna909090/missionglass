# Missionglass for VS Code

See what your AI agents say to each other, which tools they use, and where a mission goes wrong, in a tab
next to your code. Missionglass records events that your own agents send, and keeps them on your computer.

**Early version.** It has been tested on macOS with VS Code 1.151. It should also work on Windows, on Linux and
over SSH, but nobody has tried that yet. Please report problems as
[issues](https://github.com/Krishna909090/missionglass/issues).

## Start

1. Open **Missionglass** in the activity bar.
2. Choose **Explore Demo** to watch a simulated mission, or **Connect Agents** to create a project and get
   setup steps for Node.js, Python or HTTP with your key filled in.

The sidebar lists missions and open alerts. Choosing an alert shows the events it is based on. The status bar
shows how many alerts are open.

## Good to know

- **It records while VS Code is open.** All windows share one local server, which ends about ten seconds after
  the last window closes. Once you have used Missionglass, it starts with VS Code. You can turn that off with
  `missionglass.startWithVSCode`.
- **The desktop app uses the same data.** Projects and keys work in both.
- **Agents send events to port 47318.** If the port is taken, the next free one up to 47327 is used, and
  **Connect agents** shows the right address.
- **Over SSH, in WSL or in a container,** the extension runs where your code runs, and the data is there too.

## Privacy

Missionglass has no account, telemetry or update check of its own. Its tab has no network access at all: the
extension passes requests to the local server, which only this computer can reach. A project stores metadata
only until you turn on message text. The database is not encrypted.

## Settings

| Setting                        | What it does                                                              |
| ------------------------------ | ------------------------------------------------------------------------- |
| `missionglass.startWithVSCode` | Start recording when VS Code opens, once Missionglass has been used       |
| `missionglass.port`            | The first port to try                                                     |
| `missionglass.dataFolder`      | Keep the data in a folder of its own instead of sharing the desktop app's |

## Licence

Apache License 2.0. The licences of the included libraries are in `dist/THIRD_PARTY_LICENSES.txt`.
