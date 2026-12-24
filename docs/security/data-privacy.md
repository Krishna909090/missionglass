# Data and privacy

## What is stored

| Data                                                             | Default  |
| ---------------------------------------------------------------- | -------- |
| Mission goals, agent names, roles, states and times              | Kept     |
| Tool names, durations, attempts, token counts and reported costs | Kept     |
| Error messages and codes                                         | Kept     |
| Attributes your code adds                                        | Kept     |
| Message text, tool inputs, tool outputs                          | Not kept |
| A fingerprint that shows whether two messages were equal         | Kept     |
| Identities and teams that you write in the app                   | Kept     |
| A picture you choose as an avatar                                | Kept     |

Goals, error messages and attributes are free text. If they could contain private data, change what your
code sends. For attributes you can also set a list of allowed names.

Identities and teams are text that you type: names, roles, descriptions, the model and tools you expect, and a
reference to where instructions live. Missionglass never reads that reference and never sends an identity to
your agents. A picture you choose is cropped, scaled to 256 pixels and drawn again in the window before it is
stored, which removes what the file carried besides the picture, such as the place a photo was taken.

Content needs two switches: one in the SDK, one in the project. If the project's switch is off, content that
an SDK sends anyway reaches the local server and is dropped before it is stored.

OpenTelemetry traces have only the project's switch, unless your framework has one too. Texts in them stay in the
memory of the local server for up to an hour after the last step of a run, because the steps of a run only make
sense together. System prompts and reasoning are left out as soon as a trace arrives.

Claude Code reports each step to the local server with everything in it, such as the content of a file it has read. If
the project does not keep texts, they are dropped before anything is stored. If it does, that includes parts of your
code. Your own messages to Claude Code, and what it writes to you, count as message text, also where they are
shown as the goal of a mission or as a note.

## Redaction

Common API keys, tokens, passwords, private keys, credentials in URLs and card numbers are replaced before
storage. Email addresses and phone numbers are optional. This works by recognising patterns, so it **can miss
secrets** and can replace harmless text. Treat it as a safety net.

## Where it is stored

In a SQLite database that only your user account can read. It is **not encrypted**, so use disk encryption if
others can access your computer. **Settings → Show data folder** opens its folder:

| System  | Folder                                            |
| ------- | ------------------------------------------------- |
| macOS   | `~/Library/Application Support/Missionglass/data` |
| Windows | `%APPDATA%\Missionglass\data`                     |
| Linux   | `~/.config/Missionglass/data`                     |

To back it up, quit Missionglass and copy the folder. To restore, quit and copy it back.

## Deleting

You can delete a mission, an identity, a team, a project or everything. Deleting a project deletes its
identities. An export contains the identities of its project. Projects delete events after 30 days unless you change
that, and the check runs while the app is open. Deleted rows are overwritten in the database file. Copies in
backups, system snapshots or exports are not affected, and an SSD may keep old blocks.

## Network connections

| Destination       | Why                                          |
| ----------------- | -------------------------------------------- |
| `127.0.0.1:47318` | Your agents and the window reach the backend |
| Anything else     | Never                                        |

In VS Code the tab has no network access at all, and the extension passes its requests to the backend. VS Code
itself and other extensions have their own rules. **Set Up This Folder** runs the package manager of the opened
folder, which downloads the `missionglass` package from npm or PyPI. It shows the command first.

**Connect Claude Code** adds commands to the settings of Claude Code in one folder. They send its steps to
`127.0.0.1`, also when your computer uses a proxy. To notice Claude Code, the extension looks at when its session
files for the open folder changed, and never opens them.

There is no telemetry, account, update check or crash upload. The window's requests to other addresses are
cancelled. The backend process opens none. Building Missionglass from
source does download packages.
