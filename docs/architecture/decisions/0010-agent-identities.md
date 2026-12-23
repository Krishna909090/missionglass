# 10. Identities describe agents and enforce nothing

**Decision.** An agent can have an identity: a name, an avatar, a role, a department, a description,
personality, responsibilities, restrictions, and the provider, model, framework and tools a person expects it
to use. Teams group identities.

- An identity belongs to one project and is stored under the agent id that the runtime sends in its events.
  It can be written before the agent has run, and an agent that only appears in events is listed as having no
  identity yet.
- An identity is descriptive. Missionglass never sends it to a runtime and never blocks anything because of
  it. Profiles show "declared here" next to "reported by the runtime", and mark where the two differ or where
  a tool was used that is not on the declared list.
- The name of an identity is used wherever the agent is shown, and in new alerts. The name the runtime
  reported stays in the events.
- Activity, collaboration, performance and history are worked out from events by one function,
  `buildAgentHistory`. A value that was never reported is shown as not reported, not as zero. A profile reads
  the newest 20,000 events of an agent and says so when there are more.
- Teams belong to the workspace, can be linked to several projects, and hold agents from those projects. A
  recorded mission can be labelled with a team. That label is for people: Missionglass does not route work.
- Avatars are drawn by the app from a style, a colour and a number, or are a picture the user chooses. A
  picture is cropped, scaled and drawn again in the window, and the server only accepts small PNG, JPEG or WebP
  data.
- The demo has four sample identities and one sample team. Each is marked as a sample.

**Why.** A team of agents is easier to follow when its members have names and faces, and comparing what was
intended with what was reported is useful. Mixing the two up would break the first rule of this project,
which is never to show something that did not happen.

**For later.** The tables are `agent_identities`, `teams`, `team_members`, `team_projects` and
`mission_teams`. Department is a text field today. An organisation above the workspace, departments as records
of their own, roles and permissions can be added with new tables that refer to these, and the audit list
already records every change to an identity or a team.

**Cost.** Identities are not part of the events, so they are not deleted by retention and have to be deleted
by hand or with their project. Two projects that run the same agent need two identities.
