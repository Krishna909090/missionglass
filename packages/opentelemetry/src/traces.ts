import type { MissionglassEvent } from '@missionglass/event-protocol';
import type { Span } from './decode';
import { readMission } from './mission';
import { readStep, type Step } from './steps';

/** Spans that are sent together can arrive in any order, so a run is read after a short silence. */
const SILENCE_MS = 500;
/** But not later than this, if a run never falls silent. */
const PATIENCE_MS = 3_000;
/** How long to wait for the program that started a run, if that is another one. */
const REMOTE_PARENT_MS = 15_000;
/** A run that never ends, for example because the program was stopped, is forgotten after this. */
const FORGET_MS = 60 * 60_000;
const MAX_TRACES = 200;
const MAX_STEPS = 5_000;
/** In characters, for everything that is kept at the same time. */
const MAX_SIZE = 64_000_000;

interface Trace {
  projectId: string;
  traceId: string;
  quoteGoal: boolean;
  steps: Map<string, Step>;
  /** Spans whose parent is in another program, and when they arrived. */
  remote: Map<string, number>;
  tops: Set<string>;
  sent: Set<string>;
  size: number;
  touched: number;
  /** When the first span arrived that has not been read yet. */
  unread: number | null;
}

export interface News {
  projectId: string;
  events: MissionglassEvent[];
}

/**
 * Keeps the spans of runs that are still going on, because most of them only make sense together.
 * They stay in memory. Only the events that come out of them are stored.
 */
export class Traces {
  /** The one that was used last is at the end. */
  private readonly traces = new Map<string, Trace>();
  private size = 0;

  add(projectId: string, spans: Span[], quoteGoal: boolean, now = Date.now()) {
    for (const span of spans) {
      const trace = this.open(projectId, span.traceId, now);
      trace.quoteGoal = quoteGoal;
      // An exporter that got no answer sends its spans again.
      if (trace.steps.has(span.spanId) || trace.steps.size >= MAX_STEPS) continue;
      const step = readStep(span);
      trace.steps.set(step.id, step);
      if (step.parent === null) trace.tops.add(step.id);
      else if (span.remoteParent) trace.remote.set(step.id, now);
      trace.unread ??= now;
      const size = sizeOf(step);
      trace.size += size;
      this.size += size;
    }
    for (const [key, trace] of this.traces) {
      if (this.traces.size <= MAX_TRACES && this.size <= MAX_SIZE) break;
      this.drop(key, trace);
    }
  }

  /** What the spans prove that arrived since the last time. Call this a few times a second. */
  read(now = Date.now()): News[] {
    const news: News[] = [];
    for (const [key, trace] of this.traces) {
      if (now - trace.touched >= FORGET_MS) {
        this.drop(key, trace);
        continue;
      }
      let ready =
        trace.unread !== null &&
        (now - trace.touched >= SILENCE_MS || now - trace.unread >= PATIENCE_MS);
      for (const [id, arrived] of trace.remote) {
        if (now - arrived < REMOTE_PARENT_MS) continue;
        trace.remote.delete(id);
        if (trace.steps.has(trace.steps.get(id)!.parent!)) continue;
        trace.tops.add(id);
        ready = true;
      }
      if (!ready) continue;
      trace.unread = null;
      const events = readMission(trace).filter((event) => !trace.sent.has(event.eventId));
      for (const event of events) trace.sent.add(event.eventId);
      if (events.length > 0) news.push({ projectId: trace.projectId, events });
    }
    return news;
  }

  /** For a project whose data is deleted. */
  forget(projectId: string) {
    for (const [key, trace] of this.traces)
      if (trace.projectId === projectId) this.drop(key, trace);
  }

  private open(projectId: string, traceId: string, now: number): Trace {
    const key = `${projectId} ${traceId}`;
    const trace = this.traces.get(key) ?? {
      projectId,
      traceId,
      quoteGoal: false,
      steps: new Map(),
      remote: new Map(),
      tops: new Set(),
      sent: new Set(),
      size: 0,
      touched: now,
      unread: null,
    };
    trace.touched = now;
    this.traces.delete(key);
    this.traces.set(key, trace);
    return trace;
  }

  private drop(key: string, trace: Trace) {
    this.traces.delete(key);
    this.size -= trace.size;
  }
}

const sizeOf = (step: Step) =>
  500 +
  step.heard.length +
  (step.request?.length ?? 0) +
  (step.answer?.length ?? 0) +
  JSON.stringify([step.toolInput, step.toolOutput]).length;
