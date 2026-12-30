# Watch Claude Code work

Missionglass can show what Claude Code does while it does it: the commands it runs, the files it reads and
changes, the helpers it starts and what they report, and where it goes round in circles. You need the VS Code
extension. Notes need version 0.4.1.

![Claude Code has started two helpers in VS Code. Missionglass shows who asked whom, and the steps of each on a timeline.](../images/vscode-claude-code.png)

## Connect a folder

1. Open the folder in VS Code.
2. Start Claude Code in it, in a terminal or in its own extension, and give it a task. Missionglass notices and asks
   whether you want to see it. If you miss the message, choose **Connect Claude Code** in the bar at the bottom of
   the window, at the top of the Missionglass sidebar, or in the command palette.
3. Choose what to keep:
   - **Show Files and Commands** keeps your messages, the commands, and what Claude Code reads and changes. That
     includes parts of your code. It stays on your computer, unencrypted.
   - **Names and Times Only** keeps which tools were used, when, and how long they took. You can change your mind on
     the page of any task, with **Show files and commands**. It counts from the next step on.

From then on each task opens by itself, next to your code. A session that is already open is included from its next
step. Each folder has to be connected once.

Since version 0.5.0 it opens in the [office](agent-office.md), where Claude Code and its helpers sit at their desks.
Before that, the task itself opened. Click the task above the **Activity** to see everything below.

## What you see

| In Claude Code                           | In Missionglass                                                                                  |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------ |
| A message from you                       | A mission, with the message as its goal                                                          |
| A command                                | A tool call. **Timeline** shows the command, why it was run, how long it took and a short output |
| A file it reads or edits                 | A tool call. For an edit, the lines that were changed                                            |
| A helper (subagent)                      | An agent of its own, with what it was asked and its report                                       |
| What it writes before a step             | A note. The latest one is next to the tabs while it works                                        |
| A question to you                        | Claude Code is waiting                                                                           |
| Esc                                      | The mission is stopped. This needs Claude Code 2.1.335                                           |
| The same failing command again and again | An alert that shows the attempts                                                                 |

It does not show what Claude Code thinks, because Claude Code does not report that. The notes are what it says about
its next step, such as “The test expects 10% off, so the price is wrong”. Helpers do not report notes. Token counts are
missing, too.

## What changes in the folder

- `.claude/settings.local.json` gets a command for each kind of step. It sends the step to the local server and to
  nowhere else. Your own settings in that file stay as they are.
- `.gitignore` gets that file, unless Git ignores it already, because it holds the key of the project.

The command prints nothing and never fails, so Claude Code works as before when Missionglass is closed. Nothing is
recorded then.

## Settings

| Setting                          | What it does                                                          |
| -------------------------------- | --------------------------------------------------------------------- |
| `missionglass.detectClaudeCode`  | Offer to show the work of Claude Code when it runs in the open folder |
| `missionglass.openForClaudeCode` | Open the tab when Claude Code begins a task in a connected folder     |

To notice Claude Code, the extension looks at when its session files for the open folder changed. It never opens
them.

## Disconnect

Choose **Claude Code** in the bar at the bottom of the window, then **Disconnect**. This takes the commands out of the file. What was recorded
stays until you delete it. If you connect the folder again, it goes on with the same project.

## If nothing appears

- Have you sent Claude Code a message since you connected the folder? What it did before is not shown.
- Is the folder open in VS Code, and is it the folder Claude Code was started in?
- Does `/hooks` in Claude Code list commands with `/v1/claude-code`? If not, connect the folder again.
- Did you close the tab? It then stays closed until you open the folder again. The missions are in the sidebar.

## Without VS Code

In the desktop app, choose **Connect agents**, then **Claude Code**. It shows the file to save.

Missionglass is not made by Anthropic and has no connection to it.
