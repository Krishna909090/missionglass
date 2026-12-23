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

Goals, error messages and attributes are free text. If they could contain private data, change what your
code sends. For attributes you can also set a list of allowed names.

Content needs two switches: one in the SDK, one in the project. If the project's switch is off, content that
an SDK sends anyway reaches the local server and is dropped before it is stored.

## Redaction

Common API keys, tokens, passwords, private keys, credentials in URLs and card numbers are replaced before
storage. Email addresses and phone numbers are optional. This works by recognising patterns, so it **can miss
secrets** and can replace harmless text. Treat it as a safety net.

## Where it is stored

In a SQLite database that only your user account can read. It is **not encrypted**, so use disk encryption if
others can access your computer. **Settings → Show data folder** opens its folder:

| System  | Folder                                          |
| ------- | ----------------------------------------------- |
| macOS   | `~/Library/Application Support/AgentRadar/data` |
| Windows | `%APPDATA%\AgentRadar\data`                     |
| Linux   | `~/.config/AgentRadar/data`                     |

To back it up, quit AgentRadar and copy the folder. To restore, quit and copy it back.

## Deleting

You can delete a mission, a project or everything. Projects delete events after 30 days unless you change
that, and the check runs while the app is open. Deleted rows are overwritten in the database file. Copies in
backups, system snapshots or exports are not affected, and an SSD may keep old blocks.

## Network connections

| Destination       | Why                                          |
| ----------------- | -------------------------------------------- |
| `127.0.0.1:47318` | Your agents and the window reach the backend |
| Anything else     | Never                                        |

There is no telemetry, account, update check or crash upload. The window's requests to other addresses are
cancelled. The backend process opens none. Building AgentRadar from
source does download packages.
