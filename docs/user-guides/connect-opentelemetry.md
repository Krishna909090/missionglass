# Connect agents with OpenTelemetry

Many agent frameworks can report their work as OpenTelemetry traces. Missionglass takes these traces, so you
do not have to add calls to your own code. Missionglass must be open while your agents run.

**Connect agents** in the app shows these steps with your own values filled in. Choose **Other frameworks
(OpenTelemetry)** there, and then what your agents are built with.

| Framework                         | Tried with | What reports the traces                       |
| --------------------------------- | ---------- | --------------------------------------------- |
| OpenAI Agents SDK, Python         | 0.30.0     | `openinference-instrumentation-openai-agents` |
| CrewAI                            | 1.15.54    | `openinference-instrumentation-crewai`        |
| Pydantic AI                       | 2.84.0     | The framework itself                          |
| Google ADK, Python                | 2.17.1     | The framework itself                          |
| Microsoft Agent Framework, Python | 1.29.0     | The framework itself                          |
| Strands Agents, Python            | 1.71.0     | The framework itself                          |
| LiveKit Agents, Python            | 1.9.7      | The framework itself                          |
| Vercel AI SDK                     | 7.1.20     | `@ai-sdk/otel`                                |

LangGraph and LangChain have [a connection of their own](../../packages/sdk-python/README.md#langgraph-and-langchain),
which shows more while a run is going on. Their traces work too, if you already have them.

## 1. Save the settings

Create a project, then copy the lines into a `.env` file next to your agent:

```sh
OTEL_EXPORTER_OTLP_TRACES_ENDPOINT=http://127.0.0.1:47318/v1/traces
OTEL_EXPORTER_OTLP_TRACES_HEADERS=x-missionglass-key=<your project key>
OTEL_EXPORTER_OTLP_TRACES_PROTOCOL=http/protobuf
OTEL_BSP_SCHEDULE_DELAY=1000
```

These are standard settings of OpenTelemetry. The last one sends steps after one second instead of five.

Google ADK leaves out texts unless you add these two:

```sh
OTEL_SEMCONV_STABILITY_OPT_IN=gen_ai_latest_experimental
OTEL_INSTRUMENTATION_GENAI_CAPTURE_MESSAGE_CONTENT=SPAN_ONLY
```

## 2. Turn on tracing

In Python, install the exporter, and the package from the table if your framework needs one:

```sh
pip install python-dotenv opentelemetry-sdk opentelemetry-exporter-otlp-proto-http
```

Put this at the start of your program:

```python
from dotenv import load_dotenv
from opentelemetry import trace
from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import BatchSpanProcessor

load_dotenv()
provider = TracerProvider()
provider.add_span_processor(BatchSpanProcessor(OTLPSpanExporter()))
trace.set_tracer_provider(provider)
```

Then turn on your framework. Google ADK and Strands Agents need nothing more, and
[LiveKit Agents](#calls-with-livekit-agents) needs other lines.

| Framework                 | Add                                                                                                                             |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| OpenAI Agents SDK         | `from openinference.instrumentation.openai_agents import OpenAIAgentsInstrumentor`<br>`OpenAIAgentsInstrumentor().instrument()` |
| CrewAI                    | `from openinference.instrumentation.crewai import CrewAIInstrumentor`<br>`CrewAIInstrumentor().instrument()`                    |
| Pydantic AI               | `Agent.instrument_all()`                                                                                                        |
| Microsoft Agent Framework | `from agent_framework.observability import enable_instrumentation`<br>`enable_instrumentation(enable_sensitive_data=True)`      |

For the Vercel AI SDK, the app shows the code for Node.js. Give each agent a name with
`telemetry: { functionId: 'researcher' }`. Without names, Missionglass calls an agent after the tool that
starts it.

## Calls with LiveKit Agents

LiveKit has a function of its own to turn on tracing. Put this at the start of your program, outside of any
function, because LiveKit runs each call in a new process:

```python
from dotenv import load_dotenv
from livekit.agents.telemetry import set_tracer_provider
from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import BatchSpanProcessor

load_dotenv()
provider = TracerProvider()
provider.add_span_processor(BatchSpanProcessor(OTLPSpanExporter()))
set_tracer_provider(provider)
```

And this at the start of your entrypoint. Without it, the last steps of a call can get lost:

```python
async def send_last_steps():
    provider.force_flush()

ctx.add_shutdown_callback(send_last_steps)
```

Each call becomes one mission, with the caller as **User**. A turn appears when the agent has finished speaking.
If the caller interrupts, you see only the part that was spoken.

- **You need LiveKit Agents 1.4 or later.** Before that, each turn becomes a mission of its own. The names of the
  agents need 1.8.
- **What the caller said is what speech recognition understood.** Missionglass does not record or play sound.
- **What the model writes after the call is not shown**, for example a summary.
- **To keep texts out of the traces**, call `set_tracer_provider(provider, allow_pii=False)`, from version 1.8.
- **It was tried with a model that reads and writes text**, not with one that listens and speaks by itself.

## If you already send traces to another tool

Keep it, and add Missionglass as a second exporter:

```python
provider.add_span_processor(
    BatchSpanProcessor(
        OTLPSpanExporter(
            endpoint="http://127.0.0.1:47318/v1/traces",
            headers={"x-missionglass-key": "<your project key>"},
        )
    )
)
```

An OpenTelemetry Collector works as well, with its `otlp_http` exporter (`otlphttp` in older versions):

```yaml
exporters:
  otlp_http:
    traces_endpoint: http://127.0.0.1:47318/v1/traces
    headers:
      x-missionglass-key: <your project key>
```

## What you see

Each trace becomes a mission. Missionglass reads who asked whom from the order and nesting of the steps, and
shows the messages, handoffs, tool calls, models, token counts and errors.

- **Steps appear when they have ended.** OpenTelemetry reports nothing earlier. The goal and some of the
  messages between agents appear at the end of the run.
- **A step that takes longer than two minutes can raise the alert for silence.** You can allow more time in the
  project's **Settings**.
- **Only what is certain is shown.** If a trace does not say who received an answer, it shows no message.
- **Plain model calls without an agent** become one agent, named after your program (`OTEL_SERVICE_NAME`).

## Privacy

If the project does not keep message text, texts that arrive are dropped and never stored. They do reach
Missionglass on your computer, and stay in its memory for up to an hour after the last step of a run. To
keep them out completely, turn off content in your framework.

System prompts and a model's reasoning are never stored, even if a trace contains them.

## If nothing appears

- **"Last connection check" in the app does not change:** no trace has arrived. Check that the settings reach your
  program, and that your program ends normally: a script that is stopped loses its last steps. In Node.js, call
  `await provider.shutdown()` at the end.
- **The check changes but no mission appears:** the traces hold no agent, model call or tool that Missionglass
  knows.
- **Status 401:** the key is missing or was replaced. **Status 415:** the exporter uses a format other than
  Protocol Buffers or JSON.
- **gRPC does not work.** Use the exporter for HTTP. Metrics and logs are not taken either.
