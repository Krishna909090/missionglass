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
- **One button connects a folder.** It installs the package with the folder's own package manager, creates a
  project, writes the three settings to `.env`, and runs an example. Before that, one dialog lists every
  command and file, and asks whether to keep message text. Neither answer is chosen in advance by a setting.
  Installing comes first, so that a failure leaves no settings behind. A folder that is already connected
  keeps its project and key.
- **VS Code 1.105 is the oldest version.** It is the first one we tested that has SQLite built in.

**Why.** People who build agents already have an editor open. An extension needs no signed installer, and it
can run where the code runs, for example over SSH.

**Cost.**

- The setup runs code of the opened folder, such as its Python environment and the install scripts of its
  packages. So it only works in a folder that you have told VS Code to trust.
- The address and token of the server are in a file, `vscode-server.json`, that only your user account can
  read. The desktop app keeps its token in memory. Programs running as you can already read the database, so
  this gives them little that is new.
- Nothing is recorded while VS Code is closed.
- The desktop app does not look for events that the extension's server has stored. It shows them after a
  restart.
- If the desktop app has port 47318, the extension uses the next one, and agents reach the desktop app. When it
  quits, they reach nothing until VS Code is closed and opened again.
