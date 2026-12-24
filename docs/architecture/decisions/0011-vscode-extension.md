# 11. A VS Code extension with the same server and screens

**Decision.** Missionglass also runs as a VS Code extension, in `apps/vscode`. It uses the server and the user
interface of the desktop app, and adds a sidebar and a status bar item.

- **One server for all windows.** The first window starts the server as a process of its own, and the others
  join it. It belongs to no window and ends ten seconds after the last one has gone, so closing or reloading a
  window interrupts no agent. A lock on a file decides who may start it. The system releases that lock when
  the process ends in any way, so a crash leaves nothing behind.
- **A tab without network access.** The page asks the extension by message, and the extension calls the
  server. The page never gets the token, and the server accepts no web page as a caller.
- **The same data folder as the desktop app.** Projects and keys work in both. When both are open, two servers
  use one database. The server of the extension looks for events stored by the other once a second.
- **A newer build replaces the server of an older one**, and windows with the older version join it.
- **Nothing starts before the first use.** After that the server starts with VS Code.

**Why.** People who build agents already have an editor open. An extension needs no signed installer, and it
can run where the code runs, for example over SSH.

**Cost.**

- The address and token of the server are in a file, `vscode-server.json`, that only your user account can
  read. The desktop app keeps its token in memory. Programs running as you can already read the database, so
  this gives them little that is new.
- Nothing is recorded while VS Code is closed.
- The desktop app does not look for events that the extension's server has stored. It shows them after a
  restart.
- If the desktop app has port 47318, the extension uses the next one, and agents reach the desktop app. When it
  quits, they reach nothing until VS Code is closed and opened again.
