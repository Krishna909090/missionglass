# The office

Missionglass opens with the office. Every agent that takes part in a current mission has a desk in the room of its
department, and does there what its events say. From every other page, **Office** on the left leads back to it.

The mission stands above the **Activity**. Click it to see its network, conversation and timeline.

In VS Code, the office comes with the first version after 0.4.2.

| You see                                    | It means                                              |
| ------------------------------------------ | ----------------------------------------------------- |
| Typing, code on the screen                 | Working, or using a tool                              |
| A hand at the chin, three dots             | Thinking                                              |
| A light that flies to another desk         | A message                                             |
| A walk to another desk with a sheet        | Work was handed over                                  |
| A raised hand and a yellow sign            | Paused. The agent waits for a person                  |
| A clock                                    | Waiting, usually for another agent                    |
| Leaning back, a green tick                 | Completed                                             |
| Slumped, a red screen and a red room light | Failed                                                |
| Grey, "No signal"                          | The mission runs, but nothing has arrived for a while |
| An empty desk, "Not seen yet"              | The agent has a profile and has not sent an event     |

Nothing here is made up. If your agents do nothing, nobody works.

## The office is as large as your team

Only departments in which somebody is get a room. With one agent there are two rooms: that of its department and
the mission room. When more agents come, rooms and desks are added, and the others stay where they are.

When a mission has ended, its agents stay for two minutes, or until the next mission starts if that takes longer.
Then they are off duty and the office gets smaller. Tick **Off duty** at the top to see them as well.

## Move around

- Drag to move, drag with the right mouse button to turn, and scroll to zoom.
- Click an agent to see its task, tool, tokens, messages and errors. **Open full trace** shows every step.
- Double-click a room to go there. **Whole office** goes back. Esc closes the panel.
- **Cinematic** lets the camera visit the rooms in which somebody works.
- **From above** shows a plan, **List** shows the same agents without a picture.
- Each line under **Activity** opens the event it was made from.

## Put an agent into another room

Open the agent under **Agents** and write its department, for example `Security`. Without a department, Missionglass
guesses from the role and the name. Agents that fit nowhere sit at the open desks.

## If you see a list instead

The 3D view needs a graphics card that the window can use. If there is none, or if drawing is too slow, the list
appears by itself.
