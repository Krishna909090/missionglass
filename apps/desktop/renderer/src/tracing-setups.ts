/** How to turn on OpenTelemetry in a framework. Each of these was run as it is shown. */
export interface TracingSetup {
  name: string;
  language: 'Python' | 'TypeScript';
  install: string;
  code: (keepsTexts: boolean) => string;
  /** Settings that a framework needs before it sends texts. */
  forTexts?: string[];
}

const python = (packages: string, code: TracingSetup['code'] = () => '') => ({
  language: 'Python' as const,
  install: `pip install python-dotenv opentelemetry-sdk opentelemetry-exporter-otlp-proto-http${packages && ` \\\n  ${packages}`}`,
  code: (keepsTexts: boolean) =>
    `# At the start of your program, before it creates agents:
from dotenv import load_dotenv
from opentelemetry import trace
from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import BatchSpanProcessor

load_dotenv()
provider = TracerProvider()
provider.add_span_processor(BatchSpanProcessor(OTLPSpanExporter()))
trace.set_tracer_provider(provider)
${code(keepsTexts)}`.trimEnd(),
});

export const TRACING_SETUPS = {
  'openai-agents': {
    name: 'OpenAI Agents SDK',
    ...python(
      'openinference-instrumentation-openai-agents',
      () => `
from openinference.instrumentation.openai_agents import OpenAIAgentsInstrumentor

OpenAIAgentsInstrumentor().instrument()`,
    ),
  },
  crewai: {
    name: 'CrewAI',
    ...python(
      'openinference-instrumentation-crewai',
      () => `
from openinference.instrumentation.crewai import CrewAIInstrumentor

CrewAIInstrumentor().instrument()`,
    ),
  },
  'pydantic-ai': {
    name: 'Pydantic AI',
    ...python(
      '',
      () => `
from pydantic_ai import Agent

Agent.instrument_all()`,
    ),
  },
  'google-adk': {
    name: 'Google ADK',
    ...python(''),
    forTexts: [
      'OTEL_SEMCONV_STABILITY_OPT_IN=gen_ai_latest_experimental',
      'OTEL_INSTRUMENTATION_GENAI_CAPTURE_MESSAGE_CONTENT=SPAN_ONLY',
    ],
  },
  'agent-framework': {
    name: 'Microsoft Agent Framework',
    ...python(
      '',
      (keepsTexts) => `
from agent_framework.observability import enable_instrumentation

enable_instrumentation(${keepsTexts ? 'enable_sensitive_data=True' : ''})`,
    ),
  },
  strands: { name: 'Strands Agents', ...python('') },
  'ai-sdk': {
    name: 'Vercel AI SDK 7',
    language: 'TypeScript',
    install: `npm install @ai-sdk/otel @opentelemetry/api @opentelemetry/sdk-trace-node \\
  @opentelemetry/exporter-trace-otlp-proto`,
    code: () => `// At the start of your program. Start it with: node --env-file=.env
import { OpenTelemetry } from '@ai-sdk/otel';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-proto';
import { BatchSpanProcessor, NodeTracerProvider } from '@opentelemetry/sdk-trace-node';
import { registerTelemetry } from 'ai';

const provider = new NodeTracerProvider({
  spanProcessors: [new BatchSpanProcessor(new OTLPTraceExporter())],
});
provider.register();
registerTelemetry(new OpenTelemetry());

// Give each agent a name:
//   new ToolLoopAgent({ telemetry: { functionId: 'researcher' }, ... })
// A script that ends by itself has to send the last steps first:
//   await provider.shutdown();`,
  },
} satisfies Record<string, TracingSetup>;

export type TracedFramework = keyof typeof TRACING_SETUPS;

/** The standard settings of every OpenTelemetry exporter. They concern traces only. */
export const tracingEnvironment = (
  endpoint: string,
  key: string,
  setup: TracingSetup | undefined,
  keepsTexts: boolean,
) =>
  [
    `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT=${endpoint}/v1/traces`,
    `OTEL_EXPORTER_OTLP_TRACES_HEADERS=x-missionglass-key=${key}`,
    'OTEL_EXPORTER_OTLP_TRACES_PROTOCOL=http/protobuf',
    'OTEL_BSP_SCHEDULE_DELAY=1000',
    ...((keepsTexts && setup?.forTexts) || []),
  ].join('\n');
