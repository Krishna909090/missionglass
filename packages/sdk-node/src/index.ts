import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import {
  CONTENT_FIELDS,
  LIMITS,
  normaliseForFingerprint,
  redactValue,
  SCHEMA_VERSION,
  type AgentEventType,
  type MissionglassEvent,
  type AgentState,
  type Attributes,
  type ContentField,
  type EventPayload,
  type Usage,
} from './protocol';

export type { AgentEventType, MissionglassEvent, AgentState, Attributes, EventPayload, Usage };

export const DEFAULT_ENDPOINT = 'http://127.0.0.1:47318';

export interface MissionglassOptions {
  /** Defaults to MISSIONGLASS_ENDPOINT, then the desktop app's usual address. */
  endpoint?: string;
  /** Defaults to MISSIONGLASS_PROJECT_ID. */
  projectId?: string;
  /** Defaults to MISSIONGLASS_API_KEY. Keep it out of source code and browsers. */
  apiKey?: string;
  /** Everything is off by default: content stays in your process unless you turn it on. */
  capture?: { messageContent?: boolean; toolInputs?: boolean; toolOutputs?: boolean };
  /** Replace recognisable secrets before sending. On by default. */
  redactSecrets?: boolean;
  /** Events held while Missionglass is unreachable. New events are dropped once it is full. */
  bufferSize?: number;
  flushIntervalMs?: number;
  /** Time limit for one request. */
  timeoutMs?: number;
  /** Tries after the first one, before a batch is dropped. */
  maxRetries?: number;
  /** The longest close() waits for undelivered events. */
  closeTimeoutMs?: number;
  /** Told about dropped or rejected events. The SDK never throws into your agent. */
  onError?: (error: MissionglassError) => void;
}

export class MissionglassError extends Error {
  override name = 'MissionglassError';
  constructor(
    message: string,
    /** How many events were lost, 0 if none. */
    readonly droppedEvents = 0,
  ) {
    super(message);
  }
}

export interface MissionInput {
  missionId?: string;
  goal: string;
  name?: string;
  attributes?: Attributes;
}

export interface AgentInput {
  id: string;
  name?: string;
  role?: string;
  responsibility?: string;
  provider?: string;
  framework?: string;
  model?: string;
  missionId?: string;
  attributes?: Attributes;
}

/** An event to record. Anything left out is filled in: id, time, project and current mission. */
export type TrackInput = Omit<
  MissionglassEvent,
  'schemaVersion' | 'eventId' | 'occurredAt' | 'projectId' | 'missionId'
> & { missionId?: string; eventId?: string; occurredAt?: string | Date };

export interface MessageInput {
  from: string;
  to: string;
  message: string;
  usage?: Usage;
  model?: string;
  provider?: string;
  correlationId?: string;
  missionId?: string;
}

export interface ToolInput {
  agentId: string;
  toolName: string;
  input?: unknown;
  /** 1 for the first try, 2 for the first retry. */
  attempt?: number;
  missionId?: string;
}

export interface PingResult {
  ok: true;
  projectId: string;
  projectName: string;
  capture: { messageContent: boolean; toolInputs: boolean; toolOutputs: boolean };
}

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);
const MAX_REQUEST_BYTES = 1_000_000;
const cut = (text: string, length: number) => (text.length > length ? text.slice(0, length) : text);
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

type SendOutcome =
  | { kind: 'done' }
  | { kind: 'retry'; reason: string; afterMs?: number }
  | { kind: 'refused'; reason: string };

export class Missionglass {
  readonly projectId: string;
  readonly endpoint: string;
  private readonly apiKey: string;
  private readonly capture: Record<ContentField, boolean>;
  private readonly options: Required<
    Pick<
      MissionglassOptions,
      | 'redactSecrets'
      | 'bufferSize'
      | 'flushIntervalMs'
      | 'timeoutMs'
      | 'maxRetries'
      | 'closeTimeoutMs'
    >
  >;
  private readonly onError: (error: MissionglassError) => void;
  /** Random per process, so fingerprints cannot be matched against guessed text. */
  private readonly salt = randomBytes(32);
  private buffer: string[] = [];
  private currentMission: string | null = null;
  private timer: NodeJS.Timeout | null = null;
  private draining: Promise<void> | null = null;
  private closed = false;
  private abandoned = false;
  private overflow = 0;

  constructor(options: MissionglassOptions = {}) {
    // `||` on purpose: an empty line in .env means the value is missing.
    const projectId = options.projectId || process.env.MISSIONGLASS_PROJECT_ID;
    const apiKey = options.apiKey || process.env.MISSIONGLASS_API_KEY;
    if (!projectId) throw new MissionglassError('Set projectId or MISSIONGLASS_PROJECT_ID');
    if (!apiKey) throw new MissionglassError('Set apiKey or MISSIONGLASS_API_KEY');
    const endpoint = options.endpoint || process.env.MISSIONGLASS_ENDPOINT || DEFAULT_ENDPOINT;
    if (!URL.canParse(endpoint))
      throw new MissionglassError(`MISSIONGLASS_ENDPOINT is not a web address: "${endpoint}"`);
    const url = new URL(endpoint);
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && LOOPBACK.has(url.hostname)))
      throw new MissionglassError('Use https for an endpoint that is not on this machine');
    this.endpoint = url.origin;
    this.projectId = projectId;
    this.apiKey = apiKey;
    this.capture = {
      message: options.capture?.messageContent ?? false,
      toolInput: options.capture?.toolInputs ?? false,
      toolOutput: options.capture?.toolOutputs ?? false,
    };
    this.options = {
      redactSecrets: options.redactSecrets ?? true,
      bufferSize: options.bufferSize ?? 2000,
      flushIntervalMs: options.flushIntervalMs ?? 250,
      timeoutMs: options.timeoutMs ?? 3000,
      maxRetries: options.maxRetries ?? 4,
      closeTimeoutMs: options.closeTimeoutMs ?? 5000,
    };
    this.onError = options.onError ?? ((error) => console.warn(`[missionglass] ${error.message}`));
  }

  /** Starts a mission and makes it the default for later events. Returns its id. */
  async startMission(input: MissionInput): Promise<string> {
    const missionId = input.missionId ?? `mission-${randomUUID()}`;
    this.currentMission = missionId;
    await this.track({
      eventType: 'mission.started',
      missionId,
      payload: { goal: input.goal, ...(input.name && { missionName: input.name }) },
      ...(input.attributes && { attributes: input.attributes }),
    });
    return missionId;
  }

  completeMission(missionId?: string): Promise<string | null> {
    return this.track({ eventType: 'mission.completed', ...(missionId && { missionId }) });
  }

  failMission(error: unknown, missionId?: string): Promise<string | null> {
    return this.track({
      eventType: 'mission.failed',
      payload: { error: describeError(error) },
      ...(missionId && { missionId }),
    });
  }

  registerAgent(agent: AgentInput): Promise<string | null> {
    const { id, name, role, responsibility, ...rest } = agent;
    return this.track({
      eventType: 'agent.registered',
      agentId: id,
      ...rest,
      payload: {
        agentName: name ?? id,
        ...(role && { role }),
        ...(responsibility && { responsibility }),
      },
    });
  }

  startAgent(agentId: string): Promise<string | null> {
    return this.track({ eventType: 'agent.started', agentId });
  }

  completeAgent(agentId: string): Promise<string | null> {
    return this.track({ eventType: 'agent.completed', agentId });
  }

  failAgent(agentId: string, error: unknown): Promise<string | null> {
    return this.track({
      eventType: 'agent.failed',
      agentId,
      payload: { error: describeError(error) },
    });
  }

  setStatus(agentId: string, status: AgentState): Promise<string | null> {
    return this.track({ eventType: 'agent.status.changed', agentId, payload: { status } });
  }

  /** Records that one agent sent another a message. */
  message(input: MessageInput): Promise<string | null> {
    return this.directed('agent.message.sent', input);
  }

  /** Records that one agent passed its work to another. */
  handoff(input: MessageInput): Promise<string | null> {
    return this.directed('agent.handoff', input);
  }

  /** Runs a tool and records the call, its duration and its outcome. Errors are rethrown. */
  async tool<T>(input: ToolInput, run: () => T | Promise<T>): Promise<T> {
    const toolCallId = `call-${randomUUID()}`;
    const { agentId, toolName, attempt = 1 } = input;
    const base = { agentId, ...(input.missionId && { missionId: input.missionId }) };
    void this.track({
      ...base,
      eventType: 'agent.tool.called',
      payload: {
        toolName,
        toolCallId,
        attempt,
        ...(input.input !== undefined && { toolInput: input.input }),
      },
    });
    const started = performance.now();
    const finish = (outcome: EventPayload) =>
      this.track({
        ...base,
        eventType: 'agent.tool.completed',
        payload: {
          toolName,
          toolCallId,
          attempt,
          durationMs: Math.round(performance.now() - started),
          ...outcome,
        },
      });
    try {
      const output = await run();
      void finish(output === undefined ? {} : { toolOutput: output });
      return output;
    } catch (error) {
      void finish({ error: describeError(error) });
      throw error;
    }
  }

  /**
   * Records any protocol event. It only adds to a buffer, so it is quick and never rejects.
   * Resolves to the event id, or null if the event was dropped.
   */
  async track(input: TrackInput): Promise<string | null> {
    try {
      if (this.closed) throw new MissionglassError('Event dropped: this client is closed', 1);
      const missionId = input.missionId ?? this.currentMission;
      if (!missionId)
        throw new MissionglassError('Event dropped: call startMission first or pass missionId', 1);
      if (this.buffer.length >= this.options.bufferSize) {
        if (this.overflow++ === 0)
          throw new MissionglassError(
            `Buffer is full (${this.options.bufferSize} events). Dropping new events until Missionglass can be reached`,
            1,
          );
        return null;
      }
      const event = this.prepare(input, missionId);
      this.buffer.push(JSON.stringify(event));
      this.schedule();
      return event.eventId;
    } catch (error) {
      this.report(
        error instanceof MissionglassError
          ? error
          : new MissionglassError(`Event dropped: ${describeError(error).message}`, 1),
      );
      return null;
    }
  }

  /** Checks the address, the key and the project. Unlike other calls, this one rejects. */
  async ping(): Promise<PingResult> {
    let response: Response;
    try {
      response = await this.request('/v1/ping');
    } catch {
      throw new MissionglassError(
        `Cannot reach Missionglass at ${this.endpoint}. Is the app open?`,
      );
    }
    if (response.status === 401)
      throw new MissionglassError('Missionglass does not know this API key');
    if (!response.ok)
      throw new MissionglassError(`Missionglass answered with status ${response.status}`);
    const result = (await response.json()) as PingResult;
    if (result.projectId !== this.projectId)
      throw new MissionglassError(
        `This key belongs to project "${result.projectId}", not "${this.projectId}"`,
      );
    return result;
  }

  /** Waits until everything buffered so far was delivered or given up on. */
  async flush(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    while (this.buffer.length > 0 || this.draining) await this.drain();
  }

  /** Stops accepting events and flushes for at most closeTimeoutMs. */
  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    let deadline: NodeJS.Timeout | undefined;
    await Promise.race([
      this.flush(),
      new Promise<void>((resolve) => {
        deadline = setTimeout(() => {
          this.abandoned = true;
          if (this.buffer.length > 0)
            this.report(
              new MissionglassError(
                `Closed with ${this.buffer.length} events undelivered`,
                this.buffer.length,
              ),
            );
          this.buffer = [];
          resolve();
        }, this.options.closeTimeoutMs);
      }),
    ]);
    clearTimeout(deadline);
  }

  private directed(
    eventType: 'agent.message.sent' | 'agent.handoff',
    { from, to, message, usage, ...rest }: MessageInput,
  ) {
    return this.track({
      ...rest,
      eventType,
      agentId: from,
      receiverAgentId: to,
      payload: { message, ...(usage && { usage }) },
    });
  }

  private prepare(input: TrackInput, missionId: string): MissionglassEvent {
    const occurredAt = input.occurredAt ? new Date(input.occurredAt) : new Date();
    const event: MissionglassEvent = {
      ...input,
      schemaVersion: SCHEMA_VERSION,
      eventId: input.eventId ?? randomUUID(),
      occurredAt: occurredAt.toISOString(),
      projectId: this.projectId,
      missionId,
    };
    const redaction = {
      secrets: this.options.redactSecrets,
      emails: false,
      phones: false,
      cards: false,
    };
    let redactions = 0;

    if (input.payload) {
      const payload: EventPayload = { ...input.payload };
      const source = payload.message ?? payload.toolInput;
      if (source !== undefined && !payload.fingerprint)
        payload.fingerprint = createHmac('sha256', this.salt)
          .update(normaliseForFingerprint(toJson(source)))
          .digest('hex')
          .slice(0, 32);

      const withheld = new Set(payload.withheld);
      const truncated = new Set(payload.truncated);
      for (const field of CONTENT_FIELDS) {
        if (payload[field] === undefined) continue;
        if (!this.capture[field]) {
          delete payload[field];
          withheld.add(field);
          continue;
        }
        const clean = redactValue(toJson(payload[field]), redaction);
        redactions += clean.count;
        if (field === 'message') {
          const text = String(clean.value);
          payload.message = cut(text, LIMITS.messageLength);
          if (payload.message !== text) truncated.add(field);
        } else if (Buffer.byteLength(JSON.stringify(clean.value)) > LIMITS.toolPayloadBytes) {
          payload[field] = '[TRUNCATED:size]';
          truncated.add(field);
        } else {
          payload[field] = clean.value;
        }
      }
      if (withheld.size > 0) payload.withheld = [...withheld];
      if (truncated.size > 0) payload.truncated = [...truncated];
      if (payload.goal !== undefined) {
        const clean = redactValue(payload.goal, redaction);
        redactions += clean.count;
        payload.goal = cut(String(clean.value), LIMITS.goalLength);
      }
      if (payload.error) {
        const clean = redactValue(payload.error, redaction);
        redactions += clean.count;
        const { code, message } = clean.value as { code?: string; message?: string };
        payload.error = {
          ...(code && { code: cut(code, LIMITS.shortText) }),
          ...(message && { message: cut(message, LIMITS.errorLength) }),
        };
      }
      event.payload = payload;
    }
    if (input.attributes) {
      const clean = redactValue(input.attributes, redaction);
      redactions += clean.count;
      event.attributes = clean.value as Attributes;
    }
    if (redactions > 0) event.payload = { ...event.payload, redactions };
    return event;
  }

  private schedule() {
    if (this.timer || this.draining) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.drain();
    }, this.options.flushIntervalMs);
    // Capturing events should not keep the host program alive. close() delivers the rest.
    this.timer.unref();
  }

  private drain(): Promise<void> {
    this.draining ??= this.sendAll().finally(() => {
      this.draining = null;
      if (this.buffer.length > 0) this.schedule();
    });
    return this.draining;
  }

  private async sendAll() {
    while (this.buffer.length > 0 && !this.abandoned) {
      let bytes = 0;
      let size = 0;
      while (size < this.buffer.length && size < LIMITS.batchSize) {
        bytes += Buffer.byteLength(this.buffer[size]!);
        if (size > 0 && bytes > MAX_REQUEST_BYTES) break;
        size++;
      }
      const batch = this.buffer.slice(0, size);
      const failure = await this.deliver(`{"events":[${batch.join(',')}]}`);
      if (this.abandoned) return;
      this.buffer.splice(0, size);
      if (failure) this.report(new MissionglassError(`${size} events dropped: ${failure}`, size));
      if (this.overflow > 0) {
        this.report(
          new MissionglassError(
            `${this.overflow} events were dropped while the buffer was full`,
            this.overflow - 1,
          ),
        );
        this.overflow = 0;
      }
    }
  }

  /** Retries are safe because the server ignores event ids it has already seen. */
  private async deliver(body: string): Promise<string | null> {
    for (let attempt = 0; ; attempt++) {
      const outcome = await this.send(body);
      if (outcome.kind === 'done') return null;
      if (outcome.kind === 'refused' || attempt >= this.options.maxRetries || this.abandoned)
        return outcome.reason;
      const backoff = Math.min(200 * 2 ** attempt, 5000) * (0.5 + Math.random() / 2);
      await sleep(outcome.afterMs ?? backoff);
    }
  }

  private async send(body: string): Promise<SendOutcome> {
    try {
      const response = await this.request('/v1/events', body);
      if (response.status === 429) {
        const seconds = Number(response.headers.get('retry-after'));
        return {
          kind: 'retry',
          reason: 'Missionglass is receiving too many requests',
          ...(seconds > 0 && { afterMs: Math.min(seconds, 60) * 1000 }),
        };
      }
      if (response.status >= 500)
        return { kind: 'retry', reason: `Missionglass answered with status ${response.status}` };
      if (response.status === 202 || response.status === 422) {
        const { rejected } = (await response.json()) as { rejected?: { errors: string[] }[] };
        if (rejected?.length)
          this.report(
            new MissionglassError(
              `${rejected.length} events rejected: ${rejected[0]!.errors.join('; ')}`,
              rejected.length,
            ),
          );
        return { kind: 'done' };
      }
      await response.body?.cancel();
      return {
        kind: 'refused',
        reason:
          response.status === 401
            ? 'Missionglass does not know this API key'
            : `Missionglass answered with status ${response.status}`,
      };
    } catch {
      return { kind: 'retry', reason: `cannot reach Missionglass at ${this.endpoint}` };
    }
  }

  private request(path: string, body?: string): Promise<Response> {
    return fetch(this.endpoint + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
      },
      ...(body !== undefined && { body }),
      // A redirect could carry the key and events to another host.
      redirect: 'error',
      signal: AbortSignal.timeout(this.options.timeoutMs),
    });
  }

  private report(error: MissionglassError) {
    try {
      this.onError(error);
    } catch {
      // A broken error handler must not break the agent either.
    }
  }
}

/** Copies a value as JSON, so later changes to it do not alter the recorded event. */
function toJson(value: unknown): unknown {
  try {
    const text = JSON.stringify(value);
    return text === undefined ? null : (JSON.parse(text) as unknown);
  } catch {
    return '[NOT SERIALISABLE]';
  }
}

function describeError(error: unknown): { code?: string; message?: string } {
  if (error instanceof Error) {
    const code = (error as { code?: unknown }).code;
    return {
      code: typeof code === 'string' || typeof code === 'number' ? String(code) : error.name,
      message: error.message,
    };
  }
  return { message: String(error) };
}
