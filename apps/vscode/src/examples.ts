import type { Kind } from './folder';

/** Small programs that Missionglass records. They call no model, so they are free and need no account. */
export const EXAMPLES: Record<Kind, { file: string; text: (keepText: boolean) => string }> = {
  node: {
    file: 'missionglass-example.mjs',
    text: (keepText) => `// A small example that Missionglass records. It calls no model.
// Run it again with: node missionglass-example.mjs
import { Missionglass } from 'missionglass';

// Holds the address and the key of your Missionglass project. Keep that file out of Git.
process.loadEnvFile('.env');
const glass = new Missionglass({ capture: { messageContent: ${keepText} } });

await glass.startMission({ goal: 'Summarise the weekly report' });
await glass.registerAgent({ id: 'reader', name: 'Reader', role: 'Reads the report' });
await glass.registerAgent({ id: 'writer', name: 'Writer', role: 'Writes the summary' });

// Where your code gives the work to another agent:
await glass.handoff({ from: 'reader', to: 'writer', message: 'Sales grew by 12% in May.' });

// Around a tool, to record how long it took and whether it worked:
const words = await glass.tool(
  { agentId: 'writer', toolName: 'count_words' },
  () => 'Sales grew by 12% in May.'.split(' ').length,
);

// Where one agent tells another something:
await glass.message({ from: 'writer', to: 'reader', message: \`Done, in \${words} words.\` });

await glass.completeMission();
await glass.close();
`,
  },
  python: {
    file: 'missionglass_example.py',
    text: (keepText) => `"""A small example that Missionglass records. It calls no model."""

from missionglass import Missionglass

# .env holds the address and the key of your Missionglass project. Keep that file out of Git.
with Missionglass(env_file=".env", capture_messages=${keepText ? 'True' : 'False'}) as glass:
    glass.start_mission("Summarise the weekly report")
    glass.register_agent("reader", name="Reader", role="Reads the report")
    glass.register_agent("writer", name="Writer", role="Writes the summary")

    # Where your code gives the work to another agent:
    glass.handoff("reader", "writer", "Sales grew by 12% in May.")

    # Around a tool, to record how long it took and whether it worked:
    with glass.tool("writer", "count_words") as call:
        call.output = len("Sales grew by 12% in May.".split())

    # Where one agent tells another something:
    glass.message("writer", "reader", f"Done, in {call.output} words.")

    glass.complete_mission()
`,
  },
  langgraph: {
    file: 'missionglass_langgraph_example.py',
    text: (
      keepText,
    ) => `"""A small LangGraph program that Missionglass records. It calls no model."""

from langchain_core.messages import AIMessage, HumanMessage
from langgraph.graph import END, START, MessagesState, StateGraph

import missionglass.langgraph

# This one call is all your own program needs, once, before your agents run.
# .env holds the address and the key of your Missionglass project. Keep that file out of Git.
glass = missionglass.langgraph.connect(
    env_file=".env", capture_messages=${keepText ? 'True' : 'False'}
)


def reader(state: MessagesState) -> dict:
    return {"messages": [AIMessage("Sales grew by 12% in May.", name="reader")]}


def writer(state: MessagesState) -> dict:
    words = len(str(state["messages"][-1].content).split())
    return {"messages": [AIMessage(f"Done, in {words} words.", name="writer")]}


graph = StateGraph(MessagesState)
graph.add_node("reader", reader)
graph.add_node("writer", writer)
graph.add_edge(START, "reader")
graph.add_edge("reader", "writer")
graph.add_edge("writer", END)

team = graph.compile(name="Weekly report")
team.invoke({"messages": [HumanMessage("Summarise the weekly report")]})

glass.close()
`,
  },
};
