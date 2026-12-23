# Connect a Python agent

You need Python 3.10 or later in your agent's project. Missionglass must be open while your agents run.

**Connect agents** in the app shows these steps with your own values filled in. Choose **Python** there.

## 1. Save the key

Create a project, then copy the three lines into a `.env` file next to your agent. The key is shown only until
you close Missionglass. Do not commit the file.

## 2. Install the SDK

The SDK comes with the app and is not on PyPI yet. Turn on your virtual environment, then run the command that
the app shows:

```sh
pip install "<path shown in the app>/missionglass-python"
```

## 3. Check the connection

```sh
missionglass-check
```

This sends no event. It prints the project's name and what the project keeps.

## 4. Record events

```python
from missionglass import Missionglass

with Missionglass(env_file=".env", capture_messages=True) as glass:
    glass.start_mission("Summarise the weekly report")
    glass.register_agent("reader", name="Reader", role="Reads the report")
    glass.register_agent("writer", name="Writer", role="Writes the summary")

    glass.message("reader", "writer", "Here are the key points.")

    with glass.tool("writer", "save_file", input={"path": "summary.md"}) as call:
        call.output = save_file("summary.md", summary)

    glass.complete_mission()
```

The same calls work in `async` functions, without `await`. Use `async with` there.

| To record                 | Use                                                                                   |
| ------------------------- | ------------------------------------------------------------------------------------- |
| One agent passing work on | `glass.handoff(sender, receiver, text)`                                               |
| A retry                   | `attempt=2` in `glass.tool`                                                           |
| Token use                 | `input_tokens` and `output_tokens` in `glass.message`                                 |
| Waiting for a model       | `glass.set_status("writer", "thinking")` before the call                              |
| Any other state           | `glass.set_status("writer", "waiting")`                                               |
| The end of an agent       | `glass.complete_agent("writer")` or `glass.fail_agent("writer", error)`               |
| A failed mission          | `glass.fail_mission(error)`                                                           |
| Anything else             | `glass.track(event_type, ...)`, see the [protocol](../architecture/event-protocol.md) |

If several missions run at once in one program, pass `mission_id` to each call. The default is the mission that
started last.

## If messages are missing

- **"Text not captured":** turn on message text in the project's **Settings** and `capture_messages` in the SDK.
  Older messages cannot be recovered.
- **No events:** run `missionglass-check`. The SDK never raises into your agent, so look for warnings from the
  `missionglass` logger, or pass `on_error`.
- **The last events are missing:** use `with`, or make sure `glass.close()` runs, also when your agent fails.
- **A finished mission is "Running":** call `complete_mission` or `fail_mission`.

## Try the example

The source has three agents that write and test a small function without calling a model. Copy
`examples/python-multi-agent/.env.example` to `.env` in the same folder, fill it in, and run:

```sh
pip install ./packages/sdk-python
python examples/python-multi-agent/main.py          # succeeds after one review
python examples/python-multi-agent/main.py --loop   # gets stuck and triggers alerts
```
