# Threat model

This covers the desktop app and the VS Code extension at version 0.4.0. It was written by the developers and has not been reviewed
independently.

## What needs protection

Conversations and tool data in the database, project keys, and the truth of what the screens show.

## Threats and answers

| Threat                                             | Answer                                                                                                 |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| A website calls the local server                   | Requests with a foreign `Origin` are refused, and every request needs a credential                     |
| A website uses DNS rebinding                       | Requests with a foreign `Host` are refused                                                             |
| Another device on the network connects             | The server listens on `127.0.0.1` only and has no setting to change that                               |
| A project key leaks                                | It can only add events to one project. It cannot read. It can be replaced, and only its hash is stored |
| An agent sends harmful text                        | React escapes it, the content security policy blocks scripts, and the window has no Node.js access     |
| An agent sends huge or malformed data              | Strict validation, size limits, a rate limit, and redaction patterns tested against slow input         |
| Huge, packed or damaged OpenTelemetry traces       | The key is checked before the body is read. Size, nesting, steps and memory are limited                |
| An agent forges alerts or another project's events | Alert events are refused, and events must match the key's project                                      |
| Secrets end up in the database                     | Content is off by default and secrets are replaced, both in the SDK and before storage                 |
| The window is taken over                           | Sandbox, context isolation, four desktop functions with a checked sender, no navigation, no internet   |
| The tab in VS Code is taken over                   | No network access, no token, and only the API of the user interface through the extension              |
| A project's settings redirect the extension        | The port and the data folder can only be set for the whole computer, not by an opened folder           |
| A foreign folder makes the setup run its code      | The setup needs a folder that you trust in VS Code, shows every command, and asks before the first one |
| Something answers Claude Code in our place         | The command throws every answer away, so nothing reaches Claude Code                                   |
| Connecting Claude Code changes it for everyone     | Only the personal settings of one trusted folder change, after a question, and it can be undone        |
| The setup puts a key into a commit                 | The file with the key is ignored before it is written. If Git already keeps it, the setup refuses      |
| Someone starts the app as a plain Node.js program  | Switched off in release builds, along with the inspector and changes to the app's code archive         |

## What is not covered

- **Other programs running as you.** They can read the database file, and the file with the token that the VS
  Code extension writes. That includes other VS Code extensions. Missionglass cannot prevent that.
- **Someone with your unlocked computer or an unencrypted disk.**
- **An agent that lies.** Missionglass shows what it was told. A key holder can send false events to its project.
- **A tampered download.** Builds are not signed by a registered developer yet.
- **Compromised dependencies.** Versions are pinned and CI runs an audit, which only finds known problems.
- **Use by a team or over a network.** The server has no users, roles or TLS.
