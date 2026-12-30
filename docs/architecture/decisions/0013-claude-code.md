# 13. Claude Code reports its steps through hooks

**Decision.** Claude Code can run a command at each step, which it calls a hook. Missionglass adds such commands to
the settings of a folder. They send the step to `POST /v1/claude-code`, and the package `packages/claude-code` turns
it into the same events that the SDKs send.

- **One message of the person is one mission.** Everything that follows from it belongs to it, also what helpers do
  after the answer. The report of such a helper reaches Claude Code in the form of a message. It is not shown as
  one of the person.
- **Helpers are agents.** Who asked a helper for what is only shown when it is certain which call started it.
- **What it writes before a step is a note,** not a message to the person. Otherwise a note after a failed test would look
  like an answer that hides the failure. A note stands before its step, also when it arrives later. The answer is written
  in the same way and is shown once.
- **The command never gets in the way.** It is `curl` with a limit of two seconds. It prints nothing and always
  succeeds. Notes are sent in the background, because Claude Code waits
  before it shows each piece of a text. The server always gives an empty answer, because Claude Code would obey some
  answers.
- **The settings are the personal ones of one folder,** `.claude/settings.local.json`. Git ignores that file before
  the key is written. If Git already keeps it, nothing is changed. Disconnecting takes out only our own commands.
- **Nobody is connected without a yes.** The extension notices Claude Code by the times of its session files. It does
  not open them, and it does not start the server for this. The message comes once in a window. The option stays in
  the status bar.
- **The tab opens by itself, but only once.** It does not take the cursor, and it stays closed after a person has
  closed it. It shows the office, which goes on to the next task by itself. Whoever has gone to another page, or to
  the office of another project, stays there.
- **A person who stops the work has not failed.** `mission.completed` with the error code `interrupted` is shown
  as stopped.

**Why hooks.** They are documented, they arrive while the work goes on, and they work the same in a terminal and in
an editor. Session files have more in them, such as token counts, but their form is not documented. The
OpenTelemetry data of Claude Code has no names of helpers and arrives late.

**How it is tested.** With recordings of real sessions of versions 2.1.356 to 2.1.358, in a terminal and the way an
editor runs it.

**Cost.**

- What Claude Code thinks, what its helpers write between two steps, and token counts are missing.
- New versions report some things in a new way. Version 2.1.358 did so with helpers.
- Each step takes a few milliseconds longer. If the server hangs, it takes up to two seconds.
- Which steps belong together is kept in memory. After a restart of the server, a task that is going on continues, but
  its helpers are shown as new ones.
