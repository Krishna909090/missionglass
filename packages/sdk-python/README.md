# missionglass

Sends events from Python agents to [Missionglass](https://missionglass.in), which shows what your agents do in
a tab of VS Code. It has to be running on the same machine. The package has no dependencies, is typed and needs
Python 3.10 or later. LangGraph and LangChain agents need [one call](#langgraph-and-langchain).

```sh
pip install missionglass
```

Install [Missionglass for VS Code](https://marketplace.visualstudio.com/items?itemName=Krishna909090.missionglass-vscode)
and choose **Set Up This Folder**, which does the rest. Or choose **Connect Agents**, create a project and copy
its three settings into a `.env` file yourself. Keep that file out of source control.

```python
from missionglass import Missionglass

# Environment variables with the same names win over the file.
with Missionglass(env_file=".env", capture_messages=True) as glass:
    glass.start_mission("Build an e-commerce application")
    glass.register_agent("architect", name="Architecture agent", provider="anthropic")
    glass.message("architect", "developer", "Please build the cart.")

    with glass.tool("developer", "list_files", input={"path": "src"}) as call:
        call.output = list_files("src")

    glass.complete_mission()
```

The agent id `user` stands for the person who asked. Messages to and from it appear in the conversation, but
it is not counted as an agent. With it, a single agent has a conversation too:
`glass.message("user", "support", question)`.

Check a connection without sending an event: `missionglass-check`

## LangGraph and LangChain

Agents built with LangGraph or LangChain need no further changes. Call `connect` once, before they run:

```python
import missionglass.langgraph

missionglass.langgraph.connect(env_file=".env", capture_messages=True)
```

It takes the same options as `Missionglass` and needs Python 3.11 or later, which LangGraph needs too.

- Every run becomes a mission. Whoever starts it appears as "User", so a single agent has a conversation to
  look at as well.
- An agent has the name you gave it (`create_agent(name=...)`), or else the name of its node.
- It records messages between agents, handoffs, tool calls, errors, tokens and pauses for a person. A call
  to a tool that does not exist appears as a failed call.
- In a graph you built by hand, the order of the steps decides who spoke to whom. That can differ from what
  your code passed on.
- A node that asks a model without LangChain appears only once it adds an answer to `messages`.
- The goal of a mission quotes the request if both your code and the project allow message text. Otherwise it
  is the name of the graph.

Agents built directly on the OpenAI or Anthropic package are not seen. Record those with the calls above.

## Async code

Recording only adds to a buffer that a background thread sends, so the same calls work in `async`
functions, without `await`. Use `async with`, which delivers the last events without blocking the loop:

```python
async with Missionglass(env_file=".env") as glass:
    glass.start_mission("Answer the ticket")
    with glass.tool("support", "search", input=query) as call:
        call.output = await search(query)
    glass.complete_mission()
```

If several missions run at once, pass `mission_id` to each call. The default is the mission that started last.

## What leaves your process

- Message text, tool inputs and tool outputs are **off** until you turn them on with `capture_messages`,
  `capture_tool_inputs` and `capture_tool_outputs`. The project in Missionglass has its own switches, and both
  must be on for content to be stored.
- When content is off, the package sends a fingerprint in its place: a hash keyed with a random value that
  only exists in your process. It shows that two messages were equal, not what they said.
- Mission goals, agent names, roles, tool names, attributes and **error messages** are always sent.
  Do not put confidential data in them.
- Recognisable secrets are replaced before sending. This is pattern matching and can miss some.
- Dicts, lists, dataclasses and Pydantic models are sent as data. Any other object is only named by its type.

## Failure behaviour

Recording never raises into your agent and never waits for the network. If Missionglass is closed, up to
`buffer_size` events (2000) are held while each batch is retried `max_retries` times (4), then dropped.
`on_error` hears about every loss; without it, the `missionglass` logger gets a warning.

Leaving the `with` block, or calling `glass.close()`, delivers what is left for up to `close_timeout` seconds (5).
A program that ends without either tries for two seconds. In a forked process, events recorded before the
fork are sent by the parent only.
