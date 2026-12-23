# 7. Plain CSS and few libraries in the UI

**Decision.** React and React Flow, with one stylesheet. No Tailwind CSS, Framer Motion, router or state
library.

**Why.** There are six screens and one animation: a dot that travels a line when a message arrives. The
browser's own animation API does that in a few lines. Fewer packages mean fewer updates and licences.

**Cost.** If the UI grows a lot, a component system may be worth adding.
