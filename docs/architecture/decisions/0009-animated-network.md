# 9. An animated network that only shows what was recorded

**Decision.** The network screen is animated, and every movement stands for an event:

- An agent shows the state its last event reported. "Thinking" is a state of its own, which an integration
  reports before it calls its model. Missionglass never infers it.
- A message is drawn once, travelling from sender to receiver, when its event is shown: on arrival while
  following a mission, and at its step during replay. Opening a mission or jumping to a position draws no
  message, because none was sent at that moment.
- A stage is the work between two handoffs. Nobody plans stages. They are read from the events.
- The ring around the goal has one arc per stage and stays open until the mission reports that it ended,
  because nobody knows how much work is left.
- A running mission that sent nothing for as long as the stall limit stops pulsing, so a program that died
  does not look busy.
- Once a mission has ended, nothing keeps moving.

**How.** React Flow handles the graph: nodes, lines, zoom, pan, dragging and keyboard focus. States are CSS
animations of `transform` and `opacity` only, which the browser runs without the main thread. A message is
nine elements moved along the line with the browser's animation API. Motion is used where elements come and
go: agents, message texts, stages and the hover card. Agents are laid out on ellipses whose shape suits the
window. That layout is searched for, not looked up, and animation frames are used only to move agents to a
new layout.

**Why.** People asked for a picture that shows what a system of agents is doing at a glance. A picture that
moves by itself would break the first rule of this project, which is never to show something that did not
happen.

**Cost.** One more dependency. The window's script grew from 525 to 645 kB, most of that for Motion. Far away, a network of fifty agents shows names
and states only, and the text of the newest message moves to a corner. With the system setting for less
motion, states are shown by colour and word, and message texts appear without movement.
