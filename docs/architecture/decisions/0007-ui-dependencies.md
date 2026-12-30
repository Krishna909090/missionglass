# 7. Plain CSS and few libraries in the UI

**Decision.** React and React Flow, with plain stylesheets. No Tailwind CSS, router or state library.
Motion (the library formerly called Framer Motion) is used where elements come and go: on the network screen,
see [decision 9](0009-animated-network.md), and for the cards of agents and teams.
The office is the exception: it uses Three.js and a small state library, see [decision 14](0014-agent-office.md).

**Why.** There are six screens. Fewer packages mean fewer updates and licences.

**Cost.** If the UI grows a lot, a component system may be worth adding.
