import { createHash } from 'node:crypto';
import {
  LIMITS,
  SCHEMA_VERSION,
  USER_ID,
  type AgentEventType,
  type EventPayload,
  type MissionglassEvent,
} from '@missionglass/event-protocol';
import { INNER_NODES, onlyValue, type Step } from './steps';

const GOAL_LENGTH = 300;
/** The person or program that started the run. No agent has an empty name. */
const PERSON = '';
const ROUNDING_MS = 2;
/** Of the ranks that order the events of one step: from here on, they happen when it ends. */
const FIRST_AT_END = 5;
/** Deeper than any real program, and an end for spans that name each other as parents. */
const MAX_DEPTH = 500;

/** One time an agent worked: from being asked to its answer. */
interface Turn {
  step: Step;
  agent: string;
  /** The model calls and tools of this agent, without those of agents and tools inside it. */
  models: Step[];
  tools: Step[];
  /** Holds other agents without doing anything itself. */
  holdsTurns: boolean;
}

/** Where a step sits. `complete` means that every span above it has arrived. */
interface Place {
  above: Step[];
  complete: boolean;
}

/** What an agent works inside of: a tool of another agent, another agent, or the whole run. */
interface Room {
  id: string;
  /** Who speaks to the agents in there and gets their answers. */
  hostName: string;
  /** What the host does meanwhile, if that is recorded. */
  host: Turn | null;
  tool: Step | null;
}

export interface MissionInput {
  projectId: string;
  traceId: string;
  steps: ReadonlyMap<string, Step>;
  /** The outermost spans. More than one if different programs take part. */
  tops: ReadonlySet<string>;
  /** The goal is stored whatever a project captures, so it only quotes people if that is allowed. */
  quoteGoal: boolean;
}

/**
 * Reads what happened in one trace. A span arrives when it has ended, so inner steps come before the
 * steps around them. This says only what the spans so far prove: more spans add events, and never
 * change one. Ids come from the spans, so reading the same trace again gives the same events.
 */
export function readMission(input: MissionInput): MissionglassEvent[] {
  return new Mission(input).read();
}

class Mission {
  private readonly events: { at: number; position: number; event: MissionglassEvent }[] = [];
  /** When each step opens and closes, counted. Some programs round their times to milliseconds. */
  private readonly positions = new Map<string, { open: number; close: number }>();
  private readonly places = new Map<string, Place>();
  private readonly turns = new Map<string, Turn>();
  private readonly containers = new Set<string>();
  /** Steps that only repeat a step inside them, as when two libraries record the same call. */
  private readonly repeated = new Set<string>();
  private readonly actors = new Map<string, string>();
  /** For each agent: the step it began with, and one that tells the most about it. */
  private readonly seen = new Map<string, { first: Step; about: Step }>();
  /** Every step comes after the step around it. */
  private readonly ordered: Step[] = [];
  /** The turns of voice agents in a call, in order. */
  private calls: Turn[] = [];
  private callBegan = false;
  /** The runs in which a model was asked. A tool on its own does not make an agent. */
  private readonly runsWithModel = new Set<Step>();

  private readonly steps: ReadonlyMap<string, Step>;

  constructor(private readonly input: MissionInput) {
    this.steps = new Map([...input.steps].map(([id, step]) => [id, { ...step }]));
    this.putInOrder();
  }

  private putInOrder() {
    const steps = [...this.steps.values()].sort((a, b) => a.start - b.start || a.end - b.end);
    const inside = new Map<string | null, Step[]>();
    for (const step of steps) {
      const parent = step.parent !== null && this.steps.has(step.parent) ? step.parent : null;
      const siblings = inside.get(parent);
      if (siblings) siblings.push(step);
      else inside.set(parent, [step]);
    }
    let count = 0;
    // A list instead of recursion, because nothing limits how deep the spans can go.
    const waiting = (inside.get(null) ?? []).toReversed().map((step) => ({ step, done: false }));
    for (let next = waiting.pop(); next; next = waiting.pop()) {
      const { step, done } = next;
      if (done) {
        this.positions.get(step.id)!.close = count++;
        // Rounded times can make a step end just before the last one inside it.
        for (const { end } of inside.get(step.id) ?? [])
          if (end > step.end && end - step.end <= ROUNDING_MS) step.end = end;
        continue;
      }
      this.ordered.push(step);
      this.positions.set(step.id, { open: count++, close: 0 });
      waiting.push({ step, done: true });
      for (const child of (inside.get(step.id) ?? []).toReversed())
        waiting.push({ step: child, done: false });
    }
  }

  read(): MissionglassEvent[] {
    for (const step of this.ordered) this.places.set(step.id, this.placeOf(step));
    for (const step of this.ordered)
      if (step.kind === 'model' && this.place(step).complete && this.rootOf(step).call !== 'job')
        this.runsWithModel.add(this.rootOf(step));
    this.findTurns();
    this.assignSteps();
    this.dropContainers();
    this.nameRunsWithoutAgents();
    this.calls = [...this.turns.values()]
      .filter(({ step }) => step.call)
      .sort((a, b) => a.step.start - b.step.start);
    this.reportSteps();
    this.reportConversation();
    this.reportCall();
    this.reportEnds();
    for (const agent of this.seen.keys()) this.reportAgent(agent);
    return this.events
      .sort((a, b) => Math.floor(a.at) - Math.floor(b.at) || a.position - b.position)
      .map(({ event }) => event);
  }

  // --- Who does what ---------------------------------------------------------------------------

  private placeOf(step: Step): Place {
    const above: Step[] = [];
    let at = step;
    while (!this.input.tops.has(at.id)) {
      const parent = at.parent === null ? undefined : this.steps.get(at.parent);
      if (!parent || above.length >= MAX_DEPTH) return { above, complete: false };
      above.push(parent);
      at = parent;
    }
    return { above, complete: true };
  }

  private place(step: Step): Place {
    return this.places.get(step.id)!;
  }

  private rootOf(step: Step): Step {
    return this.place(step).above.at(-1) ?? step;
  }

  /** The same for all steps of a run, even before its outermost span has arrived. */
  private runOf(step: Step): string {
    const root = this.rootOf(step);
    return this.place(step).complete ? root.id : (root.parent ?? root.id);
  }

  private addTurn(step: Step, agent: string) {
    if (!this.turns.has(step.id))
      this.turns.set(step.id, { step, agent, models: [], tools: [], holdsTurns: false });
  }

  private findTurns() {
    for (const step of this.ordered) {
      if (step.kind === 'agent') {
        const name = step.agent ?? this.nameFor(step);
        if (name !== undefined) this.addTurn(step, name);
      }
      if (step.kind === 'model' && step.graph) this.findGraphTurn(step);
    }
  }

  /** An agent without a name is known by the tool that calls it, or else by the program. */
  private nameFor(agent: Step): string | undefined {
    const { above, complete } = this.place(agent);
    for (const step of above) {
      if (step.kind === 'tool') return step.tool;
      if (step.kind === 'agent') return programName(agent);
    }
    return complete ? programName(agent) : undefined;
  }

  /** In LangGraph, an agent is the node that asks the model, or the graph if the node has no name. */
  private findGraphTurn(model: Step) {
    let graph: Step | null = null;
    const { above, complete } = this.place(model);
    for (const [i, step] of above.entries()) {
      if (step.kind === 'tool' || step.kind === 'agent') break;
      const outer = above[i + 1];
      if (!outer && !complete) return; // Only the span around it shows what this one is.
      const isNode = step.graph?.node === step.label && step.graph.path !== outer?.graph?.path;
      if (!isNode) continue;
      if (!INNER_NODES.has(step.label)) return this.addTurn(step, model.agent ?? step.label);
      graph = outer ?? null;
    }
    if (graph)
      this.addTurn(graph, model.agent ?? (graph.label === 'LangGraph' ? 'Agent' : graph.label));
  }

  /** The closest agent around a step, and whether a tool lies in between. */
  private around(step: Step): { turn: Turn | null; throughTool: Step | null } {
    let throughTool: Step | null = null;
    for (const above of this.place(step).above) {
      const turn = this.turns.get(above.id);
      if (turn) return { turn, throughTool };
      if (above.kind === 'tool' && !this.repeated.has(above.id)) throughTool ??= above;
    }
    return { turn: null, throughTool };
  }

  private assignSteps() {
    for (const step of this.ordered) {
      if (step.kind === 'model' || step.kind === 'tool')
        for (const above of this.place(step).above) {
          if (this.turns.has(above.id)) break;
          if (above.kind === step.kind && above.tool === step.tool) this.repeated.add(above.id);
        }
      const { turn, throughTool } = this.around(step);
      if (!turn) continue;
      if (this.turns.has(step.id) && !throughTool) turn.holdsTurns = true;
      if (throughTool) continue;
      if (step.kind === 'model') turn.models.push(step);
      else if (step.kind === 'tool' || step.kind === 'handoff') turn.tools.push(step);
    }
    for (const turn of this.turns.values()) {
      const once = (step: Step) => !this.repeated.has(step.id);
      turn.models = turn.models.filter(once);
      turn.tools = turn.tools.filter(once);
    }
  }

  /** A team that is recorded like an agent, but only runs its members. */
  private dropContainers() {
    for (const [id, turn] of this.turns)
      if (turn.holdsTurns && turn.models.length + turn.tools.length === 0) {
        this.containers.add(id);
        this.turns.delete(id);
      }
  }

  /** Some programs only record their model calls. Then the program itself is shown as the agent. */
  private nameRunsWithoutAgents() {
    const named = new Set([...this.turns.values()].map((turn) => this.rootOf(turn.step).id));
    const runs = new Map<string, Step[]>();
    for (const step of this.ordered) {
      if (step.kind !== 'model' || !this.place(step).complete || this.repeated.has(step.id))
        continue;
      const root = this.rootOf(step);
      if (root.call === 'job') continue; // As in a summary after the call. No person asks for that.
      if (!named.has(root.id)) runs.set(root.id, [...(runs.get(root.id) ?? []), step]);
    }
    for (const [id, models] of runs) {
      const root = this.steps.get(id)!;
      const names = new Set(models.map((model) => model.agent));
      if (names.size > 1) continue; // Several agents, and nothing says who spoke to whom.
      this.addTurn(root, models[0]!.agent ?? programName(root));
      const inside = (step: Step) =>
        this.rootOf(step).id === id &&
        !this.repeated.has(step.id) &&
        !this.around(step).throughTool;
      Object.assign(this.turns.get(id)!, {
        models: models.filter(inside),
        tools: this.ordered.filter((step) => step.kind === 'tool' && inside(step)),
      });
    }
  }

  private actorOf(step: Step): string | undefined {
    if (step.agent) return step.agent;
    const turn = this.around(step).turn ?? this.turns.get(step.id);
    if (turn) return turn.agent;
    if (!this.place(step).complete) return undefined;
    if (step.callId) {
      const asker = this.ordered.find((s) => s.kind === 'model' && s.asks.includes(step.callId!));
      const actor = asker && this.actorOf(asker);
      if (actor) return actor;
    }
    const root = this.rootOf(step);
    const before = [...this.turns.values()].filter(
      (t) => step.kind === 'tool' && t.step.end <= step.start && this.rootOf(t.step) === root,
    );
    return latest(before)?.agent ?? (this.runsWithModel.has(root) ? programName(root) : undefined);
  }

  // --- What the agents did ---------------------------------------------------------------------

  private reportSteps() {
    const callsAgent = new Set<string>();
    for (const turn of this.turns.values()) {
      if (turn.step.call) continue;
      const { turn: host, throughTool } = this.around(turn.step);
      const call = throughTool ?? (host ? null : this.callThatAsked(turn));
      if (call) callsAgent.add(call.id);
    }

    for (const turn of this.turns.values()) this.saw(turn.agent, turn.step);

    for (const step of this.ordered) {
      if (this.repeated.has(step.id) || step.kind === 'other' || step.kind === 'agent') continue;
      const actor = this.actorOf(step);
      if (!actor) continue;
      this.actors.set(step.id, actor);
      this.saw(actor, step);
      const about = { step, agent: actor };
      if (step.kind === 'model') {
        const { inputTokens, outputTokens } = step;
        const usage = {
          ...(inputTokens !== undefined && { inputTokens }),
          ...(outputTokens !== undefined && { outputTokens }),
        };
        this.add('agent.status.changed', step.start, 4, 'thinking', {
          ...about,
          payload: { status: 'thinking' },
        });
        this.add('agent.status.changed', step.end, 5, 'working', {
          ...about,
          payload: {
            status: 'working',
            durationMs: duration(step),
            ...(Object.keys(usage).length > 0 && { usage }),
            ...(step.error && { error: cutError(step.error) }),
          },
        });
      }
      if (step.tool !== undefined) {
        const call = { toolName: short(step.tool), toolCallId: `call-${step.id}` };
        // The message to that agent holds the input. Twice would raise two alerts for one loop.
        const input = callsAgent.has(step.id) ? {} : toolContent('toolInput', step.toolInput);
        const output = step.error
          ? { error: cutError(step.error) }
          : toolContent('toolOutput', step.toolOutput);
        this.add('agent.tool.called', step.start, 4, 'called', {
          ...about,
          payload: { ...call, ...input },
        });
        this.add('agent.tool.completed', step.end, 7, 'completed', {
          ...about,
          payload: { ...call, durationMs: duration(step), ...output },
        });
      }
      if (step.kind === 'handoff' && step.to) {
        // In a call, this step lasts until the next agent has begun to speak.
        const [at, rank] = step.call ? [step.start, 3] : [step.end, 6];
        this.add('agent.handoff', at, rank, 'handoff', { ...about, receiver: step.to });
      }
    }
  }

  /** Notes when an agent first did something, and which model it uses. */
  private saw(agent: string, step: Step) {
    const known = this.seen.get(agent) ?? { first: step, about: step };
    if (step.start < known.first.start) known.first = step;
    if (known.about.kind !== 'model' && step.kind === 'model') known.about = step;
    this.seen.set(agent, known);
  }

  private reportAgent(agent: string) {
    const { first, about } = this.seen.get(agent)!;
    const payload = { agentName: short(agent) };
    this.add('agent.registered', first.start, 1, `agent ${agent}`, {
      agent,
      payload,
      about,
      first,
    });
  }

  // --- Who spoke to whom -----------------------------------------------------------------------

  private reportConversation() {
    const rooms = new Map<string, { room: Room; turns: Turn[] }>();
    for (const turn of this.turns.values()) {
      const room = turn.step.call ? null : this.roomOf(turn);
      if (!room) continue;
      const found = rooms.get(room.id) ?? { room, turns: [] };
      found.turns.push(turn);
      rooms.set(room.id, found);
    }
    for (const { room, turns } of rooms.values()) this.reportRoom(room, turns);
  }

  /**
   * A call goes back and forth with a person. Each turn says itself what was said in it, so this does
   * not have to wait for the end of the call.
   */
  private reportCall() {
    this.reportCallBegan();
    for (const { step, agent, models, tools } of this.calls) {
      if (step.request !== undefined)
        this.say('agent.message.sent', step.start, 2, {
          key: 'asked',
          step,
          from: PERSON,
          to: agent,
          text: step.request,
          hidden: false,
        });
      // What the agent says before it uses a tool, as in "One moment, I am looking".
      for (const model of models) {
        const used = tools.some((tool) => tool.callId && model.asks.includes(tool.callId));
        const wentOn = models.some((other) => other.start >= model.end && other !== model);
        if (!used || !wentOn || !model.answer || model.answer === step.answer) continue;
        this.say('agent.message.sent', model.end, 6, {
          key: 'said',
          step: model,
          from: agent,
          to: PERSON,
          text: model.answer,
          hidden: false,
        });
      }
      const text = step.answer;
      if (text === undefined && !this.spokeWithoutText(step)) continue;
      this.say('agent.message.sent', step.end, 6, {
        key: 'answered',
        step,
        from: agent,
        to: PERSON,
        text,
        hidden: true,
      });
    }
    this.reportUnanswered();
  }

  /** Said once, about the first turn to arrive. A call goes on for long, so this cannot wait. */
  private reportCallBegan() {
    const first = this.calls[0];
    if (!first) return;
    const { quoteGoal } = this.input;
    const words = this.calls.find(({ step }) => step.request !== undefined)?.step.request;
    // The agent may speak first. Then the person's first words are still to come.
    if (quoteGoal && words === undefined && !this.place(first.step).complete) return;
    this.callBegan = true;
    const goal = quoteGoal && words ? goalFrom(words) : `Call with ${short(first.agent)}`;
    this.reportBegin({ first: first.step }, goal, 'Is on this call');
  }

  private reportBegin(where: { step: Step } | { first: Step }, goal: string, role: string | null) {
    const { start } = 'step' in where ? where.step : where.first;
    this.add('mission.started', start, 0, 'started', { ...where, payload: { goal } });
    if (role !== null)
      this.add('agent.registered', start, 1, 'person', {
        ...('first' in where && where),
        agent: PERSON,
        payload: { agentName: 'User', role },
      });
  }

  /** LiveKit can leave out all texts. Then this step still tells that the agent spoke. */
  private spokeWithoutText(turn: Step): boolean {
    if (this.calls.some(({ step }) => step.request ?? step.answer)) return false;
    return this.ordered.some((step) => step.parent === turn.id && step.label === 'agent_speaking');
  }

  /** What a person said without getting a turn of the agent for it, as when they hang up. */
  private reportUnanswered() {
    const asked = this.calls.filter(({ step }) => step.request !== undefined);
    const noTexts = !this.calls.some(({ step }) => step.request ?? step.answer);
    const said = this.ordered.filter((step) => step.call === 'person' && this.place(step).complete);
    for (const [i, step] of said.entries()) {
      if (step.request === undefined && !noTexts) continue; // A noise, but no words.
      const next = asked.find((turn) => turn.step.start >= step.start);
      const later = said[i + 1];
      const answered =
        next &&
        (!later || next.step.start < later.start || next.step.request!.includes(step.request!));
      if (answered) continue;
      const to = this.whoListens(step);
      if (to === undefined) continue;
      this.say('agent.message.sent', step.start, 2, {
        key: 'asked',
        step,
        from: PERSON,
        to,
        text: step.request,
        hidden: true,
      });
    }
  }

  /** The agent that spoke last or took over last, or else the first one to speak. */
  private whoListens({ start }: Step): string | undefined {
    const takeovers = this.ordered.filter((step) => step.kind === 'handoff' && step.call);
    const last = [
      ...this.calls.map(({ step, agent }) => ({ at: step.start, agent })),
      ...takeovers.map((step) => ({ at: step.start, agent: step.to })),
    ]
      .sort((a, b) => a.at - b.at)
      .findLast(({ at }) => at <= start);
    return (last ?? this.calls[0])?.agent;
  }

  /** Nothing is said about an agent until it is certain what it works inside of. */
  private roomOf(turn: Turn): Room | null {
    const { turn: host, throughTool: tool } = this.around(turn.step);
    if (host)
      return {
        id: tool ? `tool ${tool.id}` : `agent ${host.step.id}`,
        host,
        hostName: host.agent,
        tool,
      };
    if (tool) {
      const hostName = this.actors.get(tool.id);
      return hostName === undefined ? null : { id: `tool ${tool.id}`, host, hostName, tool };
    }
    if (!this.place(turn.step).complete) return null;
    const call = this.callThatAsked(turn);
    if (call === null) return this.wholeRun(turn);
    const hostName = call && this.actors.get(call.id);
    if (!call || hostName === undefined) return null;
    return { id: `tool ${call.id}`, host: this.around(call).turn, hostName, tool: call };
  }

  private wholeRun(turn: Turn): Room {
    return { id: `run ${this.rootOf(turn.step).id}`, host: null, hostName: PERSON, tool: null };
  }

  /**
   * Some recorders place an agent that was called as a tool next to its caller. It then ran during
   * that call, and was asked exactly what the tool was given. Without the texts it could just as well
   * have worked at the same time, and the answer is undefined.
   */
  private callThatAsked({ step, agent, models }: Turn): Step | null | undefined {
    const run = this.runOf(step);
    const during = this.ordered.filter(
      (call) =>
        call.kind === 'tool' &&
        call.start <= step.start &&
        step.end <= call.end &&
        this.runOf(call) === run &&
        this.actorOf(call) !== agent,
    );
    const request = (step.request ?? models[0]?.request)?.trim();
    const given = during.map((call) => {
      const value = onlyValue(call.toolInput);
      return typeof value === 'string' ? value.trim() : value;
    });
    const found = request === undefined ? undefined : during[given.indexOf(request)];
    if (found) return found;
    return during.length === 0 || (request !== undefined && !given.includes(undefined))
      ? null
      : undefined;
  }

  private reportRoom(room: Room, turns: Turn[]) {
    turns.sort((a, b) => a.step.start - b.step.start);
    const passedOn = new Set<Turn>();
    const opening: Turn[] = [];
    for (const turn of turns) {
      const before = closestBefore(turn, turns);
      const speakers = this.speakersFor(turn, before, turns);
      for (const speaker of speakers) {
        passedOn.add(speaker);
        if (speaker.agent === turn.agent) continue; // It goes on with its own work.
        const handoff = this.handoffTo(turn, speaker);
        if (handoff === 'reported') continue;
        this.say(handoff ? 'agent.handoff' : 'agent.message.sent', turn.step.start, 2, {
          key: `from ${speaker.step.id}`,
          step: turn.step,
          from: speaker.agent,
          to: turn.agent,
          text: this.answerOf(speaker),
          hidden: !hasContent(speaker),
        });
      }
      if (speakers.length === 0) opening.push(turn);
    }

    for (const turn of opening) {
      const handoff = room.host && !room.tool ? this.handoffTo(turn, room.host) : null;
      if (handoff === 'reported') continue;
      this.say(handoff ? 'agent.handoff' : 'agent.message.sent', turn.step.start, 2, {
        key: 'asked',
        step: turn.step,
        from: room.hostName,
        to: turn.agent,
        text: this.askedBy(room, turn, opening.length),
        hidden: !hasContent(turn),
      });
    }
    for (const turn of turns) {
      if (passedOn.has(turn)) continue;
      const text = this.answerOf(turn);
      // An agent that failed did not answer. An agent without a word may only have acted.
      if (turn.step.error || (text === undefined && hasContent(turn))) continue;
      this.say('agent.message.sent', turn.step.end, 6, {
        key: 'answered',
        step: turn.step,
        from: turn.agent,
        to: this.receiverOf(room, turn),
        text,
        hidden: true,
      });
    }
  }

  /** The agents whose work this one goes on with, if anything shows that it does. */
  private speakersFor(turn: Turn, before: Turn[], all: Turn[]): Turn[] {
    const { after } = turn.step;
    if (after !== undefined) {
      const named = latest(all.filter((t) => t.agent === after && t.step.end <= turn.step.start));
      if (named) return [named];
    }
    return before.filter((other) => {
      if (this.handoffTo(turn, other)) return true;
      if (this.sameFlow(turn, other)) return true;
      const said = this.answerOf(other)?.trim();
      return !!said && said.length >= 12 && !!turn.models[0]?.heard.includes(said);
    });
  }

  /** Whether both are steps of one workflow, which passes the work from step to step. */
  private sameFlow(a: Turn, b: Turn): boolean {
    const flows = new Set(this.flowsAround(a.step));
    return this.flowsAround(b.step).some((id) => flows.has(id));
  }

  private flowsAround(step: Step): string[] {
    const flows: string[] = [];
    let inner = step;
    for (const above of this.place(step).above) {
      if (this.turns.has(above.id) || above.kind === 'tool') break;
      const holdsNode = inner.graph !== undefined && inner.graph.path !== above.graph?.path;
      if (above.flow || holdsNode || this.containers.has(above.id)) flows.push(above.id);
      inner = above;
    }
    return flows;
  }

  /** "reported" means that the handoff has a span of its own, and so an event already. */
  private handoffTo(turn: Turn, from: Turn): 'reported' | 'found' | null {
    const name = plainName(turn.agent);
    let found: 'found' | null = null;
    for (const step of from.tools) {
      if (step.start < from.step.start || step.end > turn.step.start) continue;
      if (step.kind === 'handoff') {
        if (step.to === turn.agent) return 'reported';
        if (step.to === undefined) found = 'found';
      } else if (/^transfer_(?:back_)?to_/.test(step.tool ?? '')) {
        const target = step.tool === 'transfer_to_agent' ? onlyValue(step.toolInput) : step.tool;
        if (target === undefined) found = 'found'; // It only says that someone took over.
        if (typeof target === 'string' && plainName(target).endsWith(name)) found = 'found';
      }
    }
    return found;
  }

  private receiverOf(room: Room, turn: Turn): string {
    // Whoever took over a conversation answers the one who started it.
    if (room.host && !room.tool && this.handoffTo(turn, room.host)) {
      const outer = this.roomOf(room.host);
      return outer ? this.receiverOf(outer, room.host) : room.hostName;
    }
    return room.hostName;
  }

  private requestOf(turn: Turn): string | undefined {
    return turn.step.request ?? turn.models[0]?.request ?? this.wrapperOf(turn)?.request;
  }

  private answerOf(turn: Turn): string | undefined {
    return (
      turn.step.answer ??
      this.wrapperOf(turn)?.answer ??
      turn.models.findLast((model) => model.answer !== undefined)?.answer
    );
  }

  /** A task that is recorded around an agent, and holds the words that the agent's span lacks. */
  private wrapperOf(turn: Turn): Step | undefined {
    const above = this.place(turn.step).above[0];
    if (!above || above.kind !== 'other' || above.flow || this.turns.has(above.id))
      return undefined;
    return above.hasContent ? above : undefined;
  }

  /** The words of a request. Never puts a person's words into the mouth of an agent. */
  private askedBy(room: Room, turn: Turn, askedCount: number): string | undefined {
    const request = this.requestOf(turn);
    if (room.tool) {
      if (askedCount > 1) return request;
      const given = onlyValue(room.tool.toolInput);
      return given === undefined || typeof given === 'string' ? given : JSON.stringify(given);
    }
    if (room.host) return this.requestOf(room.host) === request ? undefined : request;
    return request ?? (askedCount === 1 ? this.rootOf(turn.step).request : undefined);
  }

  private say(
    type: 'agent.message.sent' | 'agent.handoff',
    at: number,
    rank: number,
    message: {
      key: string;
      step: Step;
      from: string;
      to: string;
      text: string | undefined;
      /** Whether there were words that the program chose not to send. */
      hidden: boolean;
    },
  ) {
    const { text, hidden } = message;
    this.add(type, at, rank, message.key, {
      step: message.step,
      agent: message.from,
      receiver: message.to,
      payload: text ? cutMessage(text) : hidden ? { withheld: ['message'] } : {},
    });
  }

  // --- Beginning and end -----------------------------------------------------------------------

  private reportEnds() {
    const roots = new Map<string, Turn[]>();
    for (const turn of this.turns.values()) {
      if (!this.place(turn.step).complete) continue;
      const { id } = this.rootOf(turn.step);
      roots.set(id, [...(roots.get(id) ?? []), turn]);
    }
    // Agents that are only named by their steps count as well.
    for (const id of this.actors.keys()) {
      const step = this.steps.get(id)!;
      if (!this.place(step).complete) continue;
      const root = this.rootOf(step).id;
      if (!roots.has(root)) roots.set(root, []);
    }
    for (const [id, turns] of roots) {
      const root = this.steps.get(id)!;
      if (root.call === 'job' && this.callBegan) continue;
      turns.sort((a, b) => a.step.start - b.step.start);
      const first = turns[0];
      const quoted =
        this.input.quoteGoal && first ? this.askedBy(this.wholeRun(first), first, 1) : '';
      const name = turns.find((turn) => turn.step === root)?.agent || root.label;
      if (!this.callBegan)
        this.reportBegin(
          { step: root },
          goalFrom(quoted ?? '') || `${short(name)} run`,
          first ? 'Started this run' : null,
        );

      const agents = new Set<string>();
      for (const [stepId, agent] of this.actors)
        if (this.rootOf(this.steps.get(stepId)!) === root) agents.add(agent);
      const failed = new Set<string>();
      for (const { step, agent } of turns) {
        agents.add(agent);
        failed.delete(agent); // It was asked again, and may have managed this time.
        if (!step.error) continue;
        failed.add(agent);
        const payload = { error: cutError(step.error) };
        this.add('agent.failed', step.end, 8, 'failed', { step, agent, payload });
      }
      for (const agent of agents)
        if (!failed.has(agent))
          this.add('agent.completed', root.end, 9, `done ${agent}`, { step: root, agent });
      this.add(root.error ? 'mission.failed' : 'mission.completed', root.end, 10, 'ended', {
        step: root,
        ...(root.error && { payload: { error: cutError(root.error) } }),
      });
    }
  }

  private add(
    type: AgentEventType,
    at: number,
    rank: number,
    key: string,
    details: {
      /** The span this is about. */
      step?: Step;
      agent?: string;
      receiver?: string;
      payload?: EventPayload;
      /** Where to read the framework and model from, if not from the span. */
      about?: Step;
      /** Where this belongs in the order, if not at the span. */
      first?: Step;
    },
  ) {
    const { step, agent, receiver, payload } = details;
    const about = details.about ?? step;
    const { projectId, traceId } = this.input;
    const span = details.first ?? step;
    const place = span && this.positions.get(span.id);
    const position = place ? (rank < FIRST_AT_END ? place.open : place.close) + rank / 100 : 0;
    const isAgent = agent !== undefined && agent !== PERSON;
    this.events.push({
      at,
      position,
      event: {
        schemaVersion: SCHEMA_VERSION,
        eventId: `otel-${digest(`${traceId} ${step?.id ?? ''} ${key}`, 32)}`,
        eventType: type,
        occurredAt: new Date(at).toISOString(),
        projectId,
        missionId: `trace-${traceId}`,
        ...(agent !== undefined && { agentId: agentId(agent) }),
        ...(receiver !== undefined && { receiverAgentId: agentId(receiver) }),
        traceId,
        ...(step && { spanId: step.id }),
        ...(isAgent && about?.framework && { framework: short(about.framework) }),
        ...(isAgent && about?.provider && { provider: short(about.provider) }),
        ...(isAgent && about?.model && { model: short(about.model) }),
        ...(payload && { payload }),
      },
    });
  }
}

// --- Order ---------------------------------------------------------------------------------------

const latest = (turns: Turn[]): Turn | undefined =>
  turns.reduce<Turn | undefined>((a, b) => (a && a.step.end >= b.step.end ? a : b), undefined);

/** The turns that ended just before this one began, side by side if they overlapped. */
function closestBefore(turn: Turn, all: Turn[]): Turn[] {
  const earlier = all.slice(0, all.indexOf(turn)).filter((t) => t.step.end <= turn.step.start);
  const lastStart = Math.max(...earlier.map((t) => t.step.start));
  return earlier.filter((t) => t.step.end > lastStart || t.step.start === lastStart);
}

// --- Texts and names -----------------------------------------------------------------------------

const digest = (text: string, length: number) =>
  createHash('sha256').update(text).digest('hex').slice(0, length);
const goalFrom = (words: string) => words.replace(/\s+/g, ' ').trim().slice(0, GOAL_LENGTH);
const short = (text: string) => text.slice(0, LIMITS.shortText);
const duration = (step: Step) => Math.round(step.end - step.start);
const plainName = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const hasContent = (turn: Turn) =>
  turn.step.hasContent || turn.models.some((model) => model.hasContent);

const programName = (step: Step) =>
  step.service && !step.service.startsWith('unknown_service') ? step.service : 'Agent';

/** The same name gives the same id in every run, so the app can show an agent's history. */
function agentId(name: string): string {
  if (name === PERSON) return USER_ID;
  const plain = name
    .replace(/[^A-Za-z0-9._:-]+/g, '-')
    .replace(/^[._:-]+|[._:-]+$/g, '')
    .slice(0, 100);
  return plain === name && plain !== USER_ID ? plain : `${plain || 'agent'}-${digest(name, 8)}`;
}

function cutError({ code, message }: { code?: string; message?: string }) {
  return {
    ...(code && { code: short(code) }),
    ...(message && { message: message.slice(0, LIMITS.errorLength) }),
  };
}

function cutMessage(text: string): EventPayload {
  if (text.length <= LIMITS.messageLength) return { message: text };
  return { message: text.slice(0, LIMITS.messageLength), truncated: ['message'] };
}

function toolContent(field: 'toolInput' | 'toolOutput', value: unknown): EventPayload {
  if (value === undefined) return {};
  if (Buffer.byteLength(JSON.stringify(value)) <= LIMITS.toolPayloadBytes)
    return { [field]: value };
  return { [field]: '[TRUNCATED:size]', truncated: [field] };
}
