import type { Attributes, Span, Value } from './decode';

/**
 * One span, reduced to what Missionglass can show. Three dialects name the same things differently:
 * OpenTelemetry's own rules for generative AI (`gen_ai.*`), OpenInference (`openinference.*`,
 * `llm.*`) and OpenLLMetry (`traceloop.*`).
 */
export interface Step {
  id: string;
  parent: string | null;
  /** What the span is called, without what a framework adds to it. */
  label: string;
  service: string | null;
  framework: string | undefined;
  start: number;
  end: number;
  kind: 'agent' | 'model' | 'tool' | 'handoff' | 'other';
  /** The agent that does this, if the span says so itself. For an agent, its own name. */
  agent: string | undefined;
  /** Whether the agents inside pass their work on to each other. */
  flow: boolean;
  /** The agent whose work this agent continues. */
  after: string | undefined;
  /** For a handoff: who takes over. */
  to: string | undefined;
  tool: string | undefined;
  callId: string | undefined;
  toolInput: Value | undefined;
  toolOutput: Value | undefined;
  model: string | undefined;
  provider: string | undefined;
  inputTokens: number | undefined;
  outputTokens: number | undefined;
  /** What was asked, in the words of whoever asked. */
  request: string | undefined;
  /** What came out, in words. */
  answer: string | undefined;
  /** Everything a model was given, to recognise the words of another agent in it. */
  heard: string;
  /** The ids of the tool calls a model asked for. */
  asks: string[];
  /** Whether the program sends texts at all. */
  hasContent: boolean;
  error: { code?: string; message?: string } | undefined;
  /** In a call with a voice agent: a turn of the agent, words of the person, or the job around it. */
  call: 'agent' | 'person' | 'job' | undefined;
  /** Where LangGraph runs this: the node, and a path that is unique for each time it runs. */
  graph: { node: string; path: string } | undefined;
}

const MODEL_CALLS = new Set([
  'chat',
  'completion',
  'generate_content',
  'realtime_inference',
  'text_completion',
]);
/** The names that ready-made LangGraph agents give their own nodes. */
export const INNER_NODES = new Set(['model', 'agent', 'tools']);
/** LangGraph waits for people and hands work over by raising. None of these is a failure. */
const NOT_A_FAILURE =
  /\b(?:GraphInterrupt|NodeInterrupt|GraphBubbleUp|ParentCommand|GeneratorExit)\b/;
/** Enough to find an earlier answer in, without keeping whole documents in memory. */
const HEARD_LENGTH = 32_000;

export function readStep(span: Span): Step {
  const { attributes: all } = span;
  const get = (...keys: string[]) => firstText(keys.map((key) => all.get(key)));
  const count = (...keys: string[]) =>
    keys.map((key) => all.get(key)).find((n): n is number => isCount(n));

  const graph = langGraph(all);
  const langChain = graph.known || span.scope.includes('langchain');
  const crewAi = span.scope.includes('crewai');
  const operation = get('gen_ai.operation.name');
  const inference = get('openinference.span.kind');
  const traceloop = get('traceloop.span.kind');
  // Older versions of the AI SDK have names of their own.
  const aiSdk = get('ai.operationId');
  const label = labelOf(get('traceloop.entity.name') ?? span.name);
  const messages = readMessages(span);

  const step: Step = {
    id: span.spanId,
    parent: span.parentId,
    label,
    service: span.service,
    framework: graph.node === undefined ? frameworkOf(span.scope) : 'langgraph',
    start: span.start,
    end: span.end,
    kind: 'other',
    agent: undefined,
    flow:
      operation === 'invoke_workflow' ||
      traceloop === 'workflow' ||
      (crewAi && /(?:kickoff|workflow)/.test(span.name)),
    after: get('graph.node.parent_id', 'gen_ai.handoff.parent_agent'),
    to: undefined,
    tool: undefined,
    callId: undefined,
    toolInput: undefined,
    toolOutput: undefined,
    model:
      known(get('gen_ai.response.model')) ?? known(get('gen_ai.request.model', 'llm.model_name')),
    provider: providerOf(
      get('gen_ai.provider.name', 'gen_ai.system', 'llm.provider', 'llm.system'),
      graph.provider,
    ),
    inputTokens: count(
      'gen_ai.usage.input_tokens',
      'gen_ai.usage.prompt_tokens',
      'llm.token_count.prompt',
    ),
    outputTokens: count(
      'gen_ai.usage.output_tokens',
      'gen_ai.usage.completion_tokens',
      'llm.token_count.completion',
    ),
    request: messages.input.findLast((m) => isPerson(m.role) && m.text)?.text,
    answer: messages.output.findLast((m) => isModel(m.role) && m.text)?.text,
    heard: '',
    asks: messages.output.flatMap((m) => m.asks),
    hasContent: messages.input.length + messages.output.length > 0,
    error: readError(span),
    call: undefined,
    graph: graph.node === undefined ? undefined : { node: graph.node, path: graph.path },
  };

  const transfer = get('gen_ai.transfer.target.name');
  const from = get('gen_ai.agent.name', 'agent.name') ?? graph.agent;
  if (operation && MODEL_CALLS.has(operation)) step.kind = 'model';
  else if (aiSdk && /\.do(?:Generate|Stream)$/.test(aiSdk)) step.kind = 'model';
  else if (inference === 'LLM' || (!operation && get('llm.request.type'))) step.kind = 'model';
  else if (span.scope.includes('openai_agents') && /^handoff to /.test(span.name)) {
    step.kind = 'handoff';
    step.agent = get('input.value');
    step.to = get('output.value');
  } else if (traceloop === 'handoff') {
    step.kind = 'handoff';
    step.agent = get('gen_ai.handoff.from_agent') ?? from;
    step.to = get('gen_ai.handoff.to_agent');
  } else if (get('gen_ai.transfer.mode') === 'pass_control' && transfer) {
    step.kind = 'handoff';
    step.agent = from;
    step.to = transfer;
  } else if (
    operation === 'execute_tool' ||
    inference === 'TOOL' ||
    traceloop === 'tool' ||
    aiSdk === 'ai.toolCall'
  )
    step.kind = 'tool';
  else if (!langChain) {
    // CrewAI's recorder calls its tasks agents too. They only wrap the agent that does them.
    const wrapper = traceloop === 'task' || traceloop === 'workflow';
    // The outermost span of the OpenAI Agents SDK has this kind, but it is the whole run.
    const wholeRun = span.scope.includes('openai_agents') && !get('agent.name', 'graph.node.id');
    if (operation === 'invoke_agent' && !wrapper && !(crewAi && !from)) {
      step.kind = 'agent';
      const named = /^invoke_agent (.+)$/.exec(span.name)?.[1];
      step.agent =
        from ?? (traceloop === 'agent' ? label : named === step.model ? undefined : named);
    } else if (inference === 'AGENT' && !wholeRun) {
      step.kind = 'agent';
      step.agent = from ?? get('graph.node.id') ?? label;
    } else if (traceloop === 'agent') {
      step.kind = 'agent';
      step.agent = from ?? label;
    } else if (aiSdk && /^ai\.(?:generate|stream)(?:Text|Object)$/.test(aiSdk)) {
      step.kind = 'agent';
      step.agent = get('ai.telemetry.functionId');
    }
  } else {
    // What LangChain passes from step to step is the state of the program, not something said.
    step.request = step.answer = undefined;
    step.hasContent = false;
  }

  if (span.scope === 'livekit-agents') readCall(step, span.name, get);

  if (step.kind === 'model') {
    step.agent = from ?? (graph.node && !INNER_NODES.has(graph.node) ? graph.node : undefined);
    step.heard = messages.input
      .map((m) => m.text)
      .join('\n')
      .slice(0, HEARD_LENGTH);
  } else if (step.kind === 'tool') {
    step.agent = from;
    readTool(step, span, get);
  } else if (crewAi) {
    const output = structured(all.get('output.value'));
    step.request ??= get('crewai.task.description') ?? textIn(output, 'description');
    step.answer ??= textIn(output, 'raw') ?? get('traceloop.entity.output', 'crewai.crew.result');
  } else if (!langChain) {
    step.request ??= words(all.get('input.value') ?? all.get('traceloop.entity.input'));
    step.answer ??= words(
      all.get('output.value') ?? all.get('traceloop.entity.output') ?? all.get('final_result'),
    );
  }
  step.hasContent ||= step.request !== undefined || step.answer !== undefined;
  return step;
}

/**
 * LiveKit records calls. Each turn of an agent names what the person said, and how much of the answer
 * they heard before they interrupted it. Older versions use other names, and before 1.4 each turn had
 * a trace of its own.
 *
 * A call begins and ends with its session. The job around it says little: until 1.8 it ends when the
 * call begins, and on Linux its end is never sent.
 */
function readCall(step: Step, name: string, get: (...keys: string[]) => string | undefined) {
  const said = (key: string) => get(`lk.pii.${key}`, `lk.${key}`);
  if (name === 'agent_turn' || name === 'assistant_turn') {
    step.kind = 'agent';
    step.call = 'agent';
    step.request = said('user_input');
    step.answer = said('response.text');
  } else if (name === 'user_turn') {
    step.call = 'person';
    step.request = said('user_transcript');
  } else if (name === 'update_agent') {
    step.kind = 'handoff';
    step.call = 'agent';
    step.agent = get('lk.previous_agent_label');
    step.to = get('lk.agent_label');
  } else if (name === 'agent_session') step.parent = null;
  else if (name === 'job_entrypoint') step.call = 'job';
  else if (name === 'llm_request') step.kind = 'model';
  else if (name === 'function_tool') step.kind = 'tool';
}

function readTool(step: Step, span: Span, get: (...keys: string[]) => string | undefined) {
  const { attributes: all } = span;
  step.tool =
    get('gen_ai.tool.name', 'tool.name', 'ai.toolCall.name', 'traceloop.entity.name') ??
    get('lk.function_tool.name') ??
    span.name.replace(/^execute_tool /, '');
  step.callId = get(
    'gen_ai.tool.call.id',
    'tool_call.id',
    'ai.toolCall.id',
    'lk.function_tool.id',
    'traceloop.association.properties.lc_tool_call_id',
  );
  const either = (...keys: string[]) =>
    structured(keys.map((key) => all.get(key)).find((value) => value !== undefined));

  let input =
    either('gen_ai.tool.call.arguments', 'ai.toolCall.args', 'traceloop.entity.input') ??
    either('input.value', 'gen_ai.prompt') ??
    either('lk.pii.function_tool.arguments', 'lk.function_tool.arguments') ??
    structured(eventValue(span, 'gen_ai.tool.message', 'content'));
  // LangChain adds its own details to the arguments.
  if (isObject(input) && 'input_str' in input) input = input.inputs ?? input.input_str;
  step.toolInput = input;

  let output =
    either('gen_ai.tool.call.result', 'ai.toolCall.result', 'traceloop.entity.output') ??
    either('output.value', 'gen_ai.completion') ??
    either('lk.pii.function_tool.output', 'lk.function_tool.output') ??
    structured(eventValue(span, 'gen_ai.choice', 'message'));
  // The only text of a list of parts, as in [{"text": "Sunny"}].
  if (Array.isArray(output) && output.length === 1) output = textIn(output[0], 'text') ?? output;
  if (isObject(output) && isObject(output.output)) output = output.output;
  if (isObject(output)) {
    const message = output.type === 'tool' ? (output.data ?? output) : output.kwargs;
    if (isObject(message) && 'content' in message) {
      step.callId ??= textIn(message, 'tool_call_id');
      output = message.content;
      if (message.status === 'error')
        step.error ??= { code: 'error', ...(typeof output === 'string' && { message: output }) };
    } else if (Object.keys(output).length === 1 && 'value' in output) output = output.value;
  }
  if (all.get('lk.function_tool.is_error') === true)
    step.error = { code: 'tool_error', ...(typeof output === 'string' && { message: output }) };
  step.toolOutput = output;
  step.hasContent = input !== undefined || output !== undefined;
}

const eventValue = (span: Span, name: string, key: string) =>
  span.events.find((event) => event.name === name)?.attributes.get(key);

// --- Messages ------------------------------------------------------------------------------------

interface Said {
  role: string;
  text: string;
  asks: string[];
}

const isPerson = (role: string) => role === 'user' || role === 'human';
const isModel = (role: string) => role === 'assistant' || role === 'model' || role === 'ai';
const isInstruction = (role: string) => role === 'system' || role === 'developer';

/** Reads what a model was given and what it said. Instructions and reasoning are left out. */
function readMessages(span: Span): { input: Said[]; output: Said[] } {
  const input = listed(span.attributes.get('gen_ai.input.messages'), 'user');
  const output = listed(span.attributes.get('gen_ai.output.messages'), 'assistant');
  for (const { name, attributes } of span.events) {
    input.push(...listed(attributes.get('gen_ai.input.messages'), 'user'));
    output.push(...listed(attributes.get('gen_ai.output.messages'), 'assistant'));
    // Before messages were attributes, each one was an event of its own.
    const role = /^gen_ai\.(user|assistant|tool)\.message$/.exec(name)?.[1];
    if (role) input.push(message(Object.fromEntries(attributes), role));
    if (name === 'gen_ai.choice') {
      const choice = structured(attributes.get('message')) ?? null;
      output.push(message(Array.isArray(choice) ? { parts: choice } : choice, 'assistant'));
    }
  }
  const at = (key: string) => structured(span.attributes.get(key));

  // The AI SDK before it used the common names.
  const prompt = at('ai.prompt');
  if (isObject(prompt)) input.push(...listed(prompt.messages ?? [prompt.prompt ?? null], 'user'));
  input.push(...listed(at('ai.prompt.messages'), 'user'));
  const calls = at('ai.response.toolCalls');
  const asks = (Array.isArray(calls) ? calls : []).flatMap((c) => textIn(c, 'toolCallId') ?? []);
  const text = firstText([at('ai.response.text'), span.attributes.get('ai.response.object')]);
  if (text !== undefined || asks.length > 0)
    output.push({ role: 'assistant', text: text ?? '', asks });

  // LangSmith passes on what LangChain gave it, with one list for each prompt.
  const given = at('gen_ai.prompt');
  if (isObject(given) && Array.isArray(given.messages))
    input.push(...listed(given.messages.flat(), 'user'));
  const generated = at('gen_ai.completion');
  if (isObject(generated) && Array.isArray(generated.generations))
    for (const item of generated.generations.flat())
      if (isObject(item)) output.push(message(item.message ?? item.text ?? null, 'assistant'));

  input.push(...numbered(span.attributes, INPUT_KEY));
  output.push(...numbered(span.attributes, OUTPUT_KEY));
  const wanted = (m: Said) => !isInstruction(m.role);
  return { input: input.filter(wanted), output: output.filter(wanted) };
}

function listed(value: Value | undefined, role: string): Said[] {
  const messages = structured(value);
  return Array.isArray(messages) ? messages.map((item) => message(item, role)) : [];
}

function message(given: Value, role: string): Said {
  if (!isObject(given))
    return { role, text: typeof given === 'string' ? given.trim() : '', asks: [] };
  const input = given.lc && isObject(given.kwargs) ? given.kwargs : given;
  const said: Said = {
    role: textIn(input, 'role') ?? textIn(input, 'type') ?? role,
    text: '',
    asks: (Array.isArray(input.tool_calls) ? input.tool_calls : []).flatMap(
      (call) => textIn(call, 'id') ?? [],
    ),
  };
  const parts = input.parts ?? structured(input.content);
  if (!Array.isArray(parts)) {
    if (typeof parts === 'string') said.text = parts.trim();
    return said;
  }
  let texts: string[] = [];
  let before: string[] = [];
  for (const part of parts) {
    if (typeof part === 'string') texts.push(part);
    if (!isObject(part)) continue;
    const type = part.type ?? (typeof part.text === 'string' ? 'text' : undefined);
    if (type === 'text') texts.push(textIn(part, 'content') ?? textIn(part, 'text') ?? '');
    const call = type === 'tool_call' ? textIn(part, 'id') : textIn(part.toolUse, 'toolUseId');
    if (call === undefined) continue;
    said.asks.push(call);
    // What is said along with a call is not the answer yet, if more follows.
    before = [...before, ...texts];
    texts = [];
  }
  said.text = (texts.some(Boolean) ? texts : before).filter(Boolean).join('\n').trim();
  return said;
}

const INPUT_KEY = /^(?:llm\.input_messages\.(\d+)\.message|gen_ai\.prompt\.(\d+))\.(.+)$/;
const OUTPUT_KEY = /^(?:llm\.output_messages\.(\d+)\.message|gen_ai\.completion\.(\d+))\.(.+)$/;

/** Reads messages that are spread over numbered attributes. */
function numbered(attributes: Attributes, pattern: RegExp): Said[] {
  const found = new Map<number, Said & { parts: string[] }>();
  for (const [key, value] of attributes) {
    const match = pattern.exec(key);
    if (!match || typeof value !== 'string') continue;
    const position = Number(match[1] ?? match[2]);
    const field = match[3]!;
    const said = found.get(position) ?? { role: '', text: '', asks: [], parts: [] };
    found.set(position, said);
    if (field === 'role') said.role = value;
    else if (field === 'content') said.text = value;
    else if (/^contents\.\d+\.message_content\.text$/.test(field)) said.parts.push(value);
    else if (/^tool_calls\.\d+\.(?:tool_call\.)?id$/.test(field)) said.asks.push(value);
  }
  return [...found]
    .sort(([a], [b]) => a - b)
    .map(([, { role, text, asks, parts }]) => ({ role, text: text || parts.join('\n'), asks }));
}

// --- LangGraph -----------------------------------------------------------------------------------

/** LangGraph describes each step in its metadata, which both recorders pass on in their own way. */
function langGraph(attributes: Attributes) {
  const metadata = structured(attributes.get('metadata'));
  const get = (key: string) =>
    textIn(metadata, key) ??
    firstText([
      attributes.get(`traceloop.association.properties.${key}`),
      attributes.get(`langsmith.metadata.${key}`),
    ]);
  return {
    known: get('ls_integration') !== undefined,
    node: get('langgraph_node'),
    path: get('langgraph_checkpoint_ns') ?? '',
    agent: get('lc_agent_name'),
    provider: get('ls_provider'),
  };
}

// --- Small helpers -------------------------------------------------------------------------------

const isObject = (value: unknown): value is { [key: string]: Value } =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const isCount = (value: unknown) => Number.isSafeInteger(value) && (value as number) >= 0;
const firstText = (values: (Value | undefined)[]) =>
  values.find((value): value is string => typeof value === 'string' && value.trim() !== '');
const textIn = (value: Value | undefined, key: string) =>
  isObject(value) && Object.hasOwn(value, key) ? firstText([value[key]]) : undefined;
const known = (name: string | undefined) => (name?.toLowerCase() === 'unknown' ? undefined : name);

/** Some recorders name the framework here instead of whoever runs the model. */
const providerOf = (name: string | undefined, fallback: string | undefined) =>
  /^(?:langchain|langgraph|crewai|strands-agents|microsoft\.agent_framework)$/.test(name ?? '')
    ? fallback
    : known(name);

/** Attributes hold most structures as JSON text. */
function structured(value: Value | undefined): Value | undefined {
  if (typeof value !== 'string' || !/^\s*[[{"]/.test(value)) return value;
  try {
    return JSON.parse(value) as Value;
  } catch {
    return value;
  }
}

/** The only value of a call, such as the question in `{"question": "..."}`. */
export function onlyValue(value: Value | undefined): Value | undefined {
  if (!isObject(value)) return value;
  const values = Object.values(value);
  return values.length === 1 ? values[0] : value;
}

/** Plain words. Whole data structures are not something that anybody said. */
function words(value: Value | undefined): string | undefined {
  let found = structured(value);
  if (isObject(found) && Array.isArray(found.args)) {
    // The arguments of a decorated function.
    const given = [...found.args, ...Object.values(isObject(found.kwargs) ? found.kwargs : {})];
    found = given.length === 1 ? given[0] : undefined;
  }
  return firstText([onlyValue(found)]);
}

/** Recorders whose name says little about the framework. */
const FRAMEWORKS: Record<string, string> = {
  ai: 'ai-sdk',
  gen_ai: 'ai-sdk',
  'gcp.vertex.agent': 'google-adk',
};

/** "openinference.instrumentation.openai_agents" and "opentelemetry.instrumentation.crewai.x". */
function frameworkOf(scope: string): string | undefined {
  if (Object.hasOwn(FRAMEWORKS, scope)) return FRAMEWORKS[scope];
  const name = scope
    .replace(/^(?:@?openinference|opentelemetry)[./](?:instrumentation[.-])?/, '')
    .split(/[./]/)[0]!
    .replaceAll('_', '-');
  return name || undefined;
}

function labelOf(name: string): string {
  return (
    name
      .replace(/^invoke_(?:agent|workflow) /, '')
      .replace(/^invoke_workflow$/, 'Workflow')
      .replace(/_[0-9a-f]{8}-[0-9a-f-]{27}/, '')
      .replace(/\.(?:workflow|agent|task|tool|kickoff)$/, '')
      .trim() || 'Agent'
  );
}

function readError({ failed, statusMessage, attributes, events }: Span): Step['error'] {
  const thrown = events.findLast((event) => event.name === 'exception')?.attributes;
  const code = firstText([attributes.get('error.type'), thrown?.get('exception.type')]);
  if (!failed && !attributes.has('error.type')) return undefined;
  const message = firstText([thrown?.get('exception.message'), statusMessage.split('\n')[0]]);
  if (NOT_A_FAILURE.test(`${code} ${message}`)) return undefined;
  return { ...(code && { code: code.split('.').at(-1)! }), ...(message && { message }) };
}
