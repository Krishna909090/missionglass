# 14. An office in 3D that only shows what was recorded

**Decision.** The page "Office", with the title Agent Alliance, shows the agents of the current missions as
characters in a building. Their department is a room, their state is what they do at their desk. A handoff is a walk to another desk
and a message is a light that flies there. The picture is drawn with Three.js, through React Three Fiber.

**One source.** The page reads the events of the missions that run now over the connection that all pages use, and
passes them to `buildMissionView`, like every screen of a mission. The way is always the same:

```text
events -> buildMissionView -> crew.ts (who, where, how) -> stage.ts (movement) -> scene (picture)
```

Nothing goes back. The stage cannot change what the app says about an agent, and the server knows nothing of it.

**Nothing is made up.**

- A character works only while its mission runs and its last state says so. If the mission has sent nothing for as
  long as the project's stall limit, everyone in it shows "No signal" instead.
- Without a connection nobody moves, and the page says that this is the last known state.
- Lights, screens and machines in a room run only while an agent in that room is active.
- The figures on the screens are counted from events. There is no progress in percent, because no event reports it.
- Only new events cause movement. Loading a mission moves nobody. Characters that have nothing to do may look
  around now and then. Their sign still says "Idle" or "Waiting".
- When a mission begins, its agents meet the person at the table before they go to their desks. It happens once per
  mission and takes about four seconds after the last one has sat down, ten at most. No text is shown there, because
  nobody recorded such a talk. Work does not wait for it: signs, activity and messages go on as they are reported.
- Agents that are idle or completed go to the cafeteria or the cinema after a short pause. These are the two states
  that say "nothing to do". Whoever waits, is paused, has failed or is silent stays at the desk, since that may
  need a person. New work turns an agent round on its way.
- The person has a seat in the mission room, but no buttons to approve, pause or stop. Missionglass records agents
  and cannot control them, so such a button would do nothing. When an agent is paused, a lamp lights up there, and
  the name of the person leads to the agent.

**It is the first page.** Missionglass starts with the office of the project, and the demo and each task of Claude
Code open there. It answers first what people ask first: who is at work, and does anybody need help. The mission, with
its network and timeline, is one click away. An alert or a mission that a person chooses still opens its own page.

**Departments are partly a guess.** The department in the profile of an agent counts. Without one, words in its role
and then in its name decide, and the panel says so. Whoever fits nowhere sits at an open desk.

**The building follows the team.**

- Only departments with somebody in them have a room. The mission room and the cafeteria are always there, and the
  cinema as soon as there is a department in front of it. Both are next to the entrance and never move. They have
  14 places, and the table has 12. Whoever finds none stays at the desk, so the rooms need not grow with the team.
- The rooms are placed from the door outwards, in the order in which they are needed. So an office that grows does
  not move the people in it. A room that is no longer needed is given to another department.
- A project remembers every agent that it has ever seen. So the office shows those whose mission runs, or ended
  less than two minutes ago, or is the newest one. A mission that has said nothing for an hour counts as ended.
  The others are off duty, and one tick shows them as well.
- A person who has moved the camera keeps it, also when the building grows.

**Names do not cover each other, nor the agents.** From afar a tag is one short line with the name and a sign. In a
large team, in a narrow window and at the table, only the sign is left. The words come back when the camera or the
pointer comes closer. Names make room to both sides, or go up. While somebody walks, each name starts
from where it was in the picture before, because the best places change too fast to follow.

**How it stays light.**

- The 3D libraries are a file of their own, about 1 MB. The window opens first and then loads them, so a slow
  computer shows the menu and the activity before the picture.
- Everything is built from simple shapes in code. There are no models, pictures or fonts to download.
- Equal parts are drawn together. A picture is only drawn when something changes, at 30 per second for work at a
  desk and 60 for walking, and not at all while nothing moves. For the same reason the film in the cinema stops two
  minutes after the last one has come in.
- The events of at most eight missions are read at the same time.
- The list shows the same agents without a picture. It appears by itself where 3D is missing or too slow. With less
  motion asked for, everyone is where they belong at once.

**Why these libraries.** A room that can be turned, with shadows and fifty characters, is beyond CSS and SVG. React
Three Fiber lets the scene be written like the rest of the UI. Zustand holds how a person looks at the office, since
the picture reads it outside of React's own tree. It is used on this page only.

**Cost.**

- Four more libraries: `three`, `@react-three/fiber`, `@react-three/drei` and `zustand`.
- The 3D view needs WebGL 2. Its names are buttons, so it works with a keyboard, but for a screen reader the list is
  the better view.
- Automated tests check the movement as numbers and the page in a real window. Whether it looks right is still
  checked by eye.
