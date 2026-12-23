# Agents and teams

An identity gives an agent a name, an avatar and a description. It is for the people who watch the agents:
Missionglass does not configure, start or control an agent, and nothing you write here is sent to it.

## Give an agent an identity

1. Open **Agents** and choose **Create agent**.
2. Type a name. The **Agent ID** has to be the id your agent sends with its events, for example the `id` in
   `glass.registerAgent({ id: 'nova' })`. That is how the identity and the events find each other.
3. Choose an avatar: a symbol or a persona in one of twelve colours, or your own picture.
4. Add what helps: role, department, personality, responsibilities, what it should not do, mission types, and
   the provider, model, framework and tools you expect it to use.

An agent that has already sent events appears in **Agents** as "No identity yet". Open it and choose **Give it
an identity**: the name, role and model it reported are filled in.

You can create an identity before the agent has ever run. It then says "Not seen yet".

## Read a profile

| Section          | Where it comes from                                                              |
| ---------------- | -------------------------------------------------------------------------------- |
| Identity         | What you wrote                                                                   |
| Responsibilities | What you wrote                                                                   |
| Configuration    | What you declared, next to what the runtime reported in its events               |
| Activity         | The last state, mission and events the agent reported                            |
| Collaboration    | Recorded messages and handoffs over all stored missions                          |
| Performance      | Sums of what the agent reported: missions, failures, tool calls, tokens and cost |
| History          | Its missions, its errors, and alerts about it with the notes people left         |

- **Differs** marks a provider, model or framework that is not what you declared.
- **Not on the declared list** marks a tool that was used although you listed other tools. Nothing is blocked.
- **Not reported** means the agent never sent that value. Missionglass does not estimate tokens, prices or times.
- **Depends on** counts the times another agent wrote back after this one had written to it.
- A profile reads the newest 20,000 events of an agent. It says so when older ones are left out.

## In the network

An agent with an identity is drawn with its avatar, name and role. Select it to see its details and choose
**Open profile**, or double-click it. **Past collaboration** adds dashed lines between agents that wrote to each
other in other missions of the project. Those lines never move: they are not messages.

## Teams

Open **Teams** and choose **Create team**. Pick the projects the team works in and the agents that belong to
it. Only agents with an identity can join. A team card shows its members and, under **Collaboration inside the
team**, how often they wrote and handed work to each other.

To label a mission with the team that was responsible, open the mission and choose the team next to its
status. The label is for people. Missionglass does not assign or route work.

## The demo

The demo has four sample agents (Alex, Athena, Nova and Sherlock) and the sample team Software Development.
They are marked **Sample**. You can edit them, and they are made again each time the demo is played.

## Delete

Deleting an identity removes the name, the avatar and the description, and takes the agent out of its teams.
The recorded events stay, and the agent is listed again as "No identity yet". Deleting a project deletes its
identities. Identities are not removed by the retention period, because they are not events.
