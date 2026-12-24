import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { basename } from 'node:path';
import {
  INTERRUPTED,
  LIMITS,
  normaliseForFingerprint,
  SCHEMA_VERSION,
  USER_ID,
  type AgentEventType,
  type AgentState,
  type EventPayload,
  type MissionglassEvent,
} from '@missionglass/event-protocol';
import {
  endedInBackground,
  fitted,
  helpersStillRunning,
  isObject,
  readHook,
  text,
  toolInput,
  toolOutput,
  written,
  type Hook,
} from './hook';

/** What the project stores. Some texts would otherwise end up in fields that are always stored. */
export interface Keeps {
  messageContent: boolean;
  toolOutputs: boolean;
}

const CLAUDE = 'claude-code';
/** The tool that starts a helper. It was called Task in older versions. */
const STARTS_HELPER = new Set(['Agent', 'Task']);
/** With this a helper says that it is done. What it says comes with the end of the helper. */
const HANDS_BACK = 'SubagentHandback';
/** How long the report of a helper can take to reach Claude Code after its answer. */
const DELIVERY_MS = 5_000;
const CHANGES_FILES = new Set(['Edit', 'MultiEdit', 'NotebookEdit', 'Write']);
/** These show a question and wait for the answer of the person. */
const ASKS_PERSON = new Set(['AskUserQuestion', 'ExitPlanMode']);
/** With any other step there is nothing to show yet, as when Claude Code is only opened. */
const BEGINS_TASK = new Set(['UserPromptSubmit', 'PreToolUse', 'SubagentStart', 'Stop']);
const GOAL_LENGTH = 300;
const FORGET_MS = 24 * 60 * 60_000;
const MAX_TASKS = 500;

interface Helper {
  /** The agent it is shown as. */
  agent: string;
  /** Who started it, once that is certain. */
  caller: string | null;
  startedAt: number;
  /** "done": Claude Code goes on with its report, but may not have it yet. */
  state: 'working' | 'done' | 'delivered';
}
interface Call {
  tool: string;
  agent: string;
}
/** A call that starts a helper, until it is certain which helper that is. */
interface Request extends Call {
  type: string;
  prompt: string;
  /** Known once the call has returned. A helper in the background can begin after that. */
  helper: string | null;
}

/** Something Claude Code writes. It comes in pieces, which can arrive in any order. */
interface Writing {
  id: string;
  pieces: string[];
  /** How many pieces there are, once that is known. */
  length: number | null;
  since: number;
  /** When the first call that belongs to it began, if there is one. */
  before: number | null;
}

/** Everything that follows from one message of the person. It is shown as one mission. */
interface Task {
  projectId: string;
  missionId: string;
  session: string;
  /** "waiting": Claude Code has answered, but helpers go on in the background. */
  state: 'running' | 'waiting' | 'ended';
  helpers: Map<string, Helper>;
  /** Tool calls that have begun and not ended. */
  open: Map<string, Call>;
  requests: Map<string, Request>;
  /** The helpers that go on in the background. */
  running: Set<string>;
  /** When to stop waiting for the last reports, if only those are missing. */
  settleAt: number | null;
  /** What was written last, until it is clear whether it is the answer or a note before the next step. */
  writing: Writing | null;
  /** The id of the text that was dealt with last. What is left of it can come late. */
  written: string;
  /** When the first call began since Claude Code last had to think. */
  calledAt: number | null;
  /** How often a file was changed. Running the same tests again after that is not a loop. */
  changes: number;
  touched: number;
}

/**
 * Turns the steps that Claude Code reports into events. It reports each step on its own, so this
 * remembers what is going on. Only the events are stored.
 */
export class ClaudeCode {
  /** By project and message. A message that Claude Code sent to itself leads to the task it is about. */
  private readonly tasks = new Map<string, Task>();
  private readonly salt = randomBytes(32);

  /** `isKnown` tells whether a mission was begun before the server was started again. */
  constructor(private readonly isKnown: (projectId: string, missionId: string) => boolean) {}

  read(projectId: string, body: unknown, keeps: Keeps, now = Date.now()): MissionglassEvent[] {
    const hook = readHook(body);
    if (!hook) return [];
    this.forgetOld(now);
    const report = new Report(projectId, hook.model, now);
    if (hook.name === 'SessionEnd') {
      for (const task of this.tasksOf(projectId, hook.session)) this.end(task, report);
      return report.events;
    }
    const task = this.taskFor(projectId, hook, keeps, report);
    if (task) {
      task.touched = now;
      this.step(task, hook, keeps, report);
    }
    return report.events;
  }

  /**
   * Ends the tasks that have only waited for reports. Claude Code can also get those while it works, and
   * does not say so.
   */
  settle(now = Date.now()): MissionglassEvent[] {
    return [...new Set(this.tasks.values())].flatMap((task) => {
      if (task.settleAt === null || now < task.settleAt) return [];
      const report = new Report(task.projectId, undefined, now);
      this.end(task, report);
      return report.events;
    });
  }

  forget(projectId: string) {
    for (const [key, task] of this.tasks) if (task.projectId === projectId) this.tasks.delete(key);
  }

  private forgetOld(now: number) {
    for (const [key, task] of this.tasks)
      if (now - task.touched > FORGET_MS || this.tasks.size > MAX_TASKS) this.tasks.delete(key);
      else break;
  }

  private tasksOf = (projectId: string, session: string) =>
    new Set(
      [...this.tasks.values()].filter(
        (task) => task.projectId === projectId && task.session === session,
      ),
    );

  // --- Which task a step belongs to --------------------------------------------------------------

  private taskFor(projectId: string, hook: Hook, keeps: Keeps, report: Report): Task | null {
    const others = this.tasksOf(projectId, hook.session);
    // A helper belongs to the task that started it, also when the person has written again since.
    if (hook.helper) for (const task of others) if (task.helpers.has(hook.helper.id)) return task;
    const key = `${projectId} ${hook.prompt}`;
    const known = this.tasks.get(key);
    if (known) {
      // The one that was used last is at the end.
      this.tasks.delete(key);
      this.tasks.set(key, known);
      return known;
    }
    if (!BEGINS_TASK.has(hook.name)) return null;
    const prompt = hook.name === 'UserPromptSubmit' ? text(hook.all.prompt) : null;
    const ended = prompt === null ? null : endedInBackground(prompt);
    if (ended !== null)
      for (const task of others)
        if (task.state !== 'ended' && task.helpers.has(ended)) {
          task.helpers.get(ended)!.state = 'delivered';
          this.tasks.set(key, task);
          return task;
        }
    // A new message while the last one is still being worked on takes its place.
    for (const other of others) if (other.state === 'running') this.end(other, report);

    const task: Task = {
      projectId,
      missionId: `claude-${plain(hook.prompt)}`,
      session: hook.session,
      state: 'running',
      helpers: new Map(),
      open: new Map(),
      requests: new Map(),
      running: new Set(),
      settleAt: null,
      writing: null,
      written: '',
      calledAt: null,
      changes: 0,
      touched: report.now,
    };
    this.tasks.set(key, task);
    if (this.isKnown(projectId, task.missionId)) return task;

    const words = prompt === null || ended !== null ? '' : written(prompt);
    const place = basename(hook.folder.replaceAll('\\', '/')) || 'a folder';
    const goal = keeps.messageContent ? words.replace(/\s+/g, ' ').slice(0, GOAL_LENGTH) : '';
    report.add(task, 'mission.started', null, {
      payload: { goal: goal || `${ended === null ? 'Work' : 'Background work'} in ${place}` },
    });
    report.add(task, 'agent.registered', USER_ID, {
      payload: { agentName: 'User', role: 'Gave this task' },
    });
    report.add(task, 'agent.registered', CLAUDE, {
      payload: { agentName: 'Claude Code', role: 'Coding assistant' },
    });
    if (words) report.say(task, USER_ID, CLAUDE, words);
    return task;
  }

  // --- What happened -----------------------------------------------------------------------------

  private step(task: Task, hook: Hook, keeps: Keeps, report: Report) {
    const { all } = hook;
    if (hook.tool === HANDS_BACK) return;
    const helper = hook.helper && this.helper(task, hook.helper, report);
    if (helper && helper.state !== 'working') {
      // What is left of its last step. It can also be asked to go on.
      if (hook.name !== 'SubagentStart' && hook.name !== 'PreToolUse') return;
      helper.state = 'working';
    }
    const agent = helper ? helper.agent : CLAUDE;
    const state = (status: AgentState) =>
      report.add(task, 'agent.status.changed', agent, { payload: { status } });
    switch (hook.name) {
      case 'UserPromptSubmit':
        task.state = 'running';
        task.settleAt = null;
        task.calledAt = null;
        return state('thinking');
      case 'MessageDisplay':
        return this.wrote(task, hook, keeps, report);
      case 'PreToolUse':
        // Another program can make Claude Code go on after its answer.
        if (!hook.helper) {
          task.state = 'running';
          task.settleAt = null;
          task.calledAt ??= report.now;
          if (task.writing) {
            task.writing.before ??= task.calledAt;
            if (isWhole(task.writing)) this.note(task, report);
          }
        }
        return this.called(task, hook, agent, report);
      case 'PermissionRequest':
        return state('waiting');
      case 'PostToolUse':
        return this.returned(task, hook, agent, report);
      case 'PostToolUseFailure':
        return this.failed(task, hook.callId, report, {
          code: all.is_interrupt === true ? INTERRUPTED : 'error',
          message: reason(text(all.error), keeps),
        });
      case 'PermissionDenied':
        return this.failed(task, hook.callId, report, {
          code: 'not_allowed',
          message: 'It was not allowed to run.',
        });
      case 'PostToolBatch':
        // Whatever is still open now was never run, for example because it was not allowed.
        for (const call of Array.isArray(all.tool_calls) ? all.tool_calls.filter(isObject) : [])
          this.failed(task, text(call.tool_use_id), report, {
            code: 'not_run',
            message: reason(text(call.tool_response), keeps) || 'It was not run.',
          });
        if (!hook.helper) task.calledAt = null;
        return state('thinking');
      case 'SubagentStop':
        return this.helperDone(task, hook, report);
      case 'Stop':
        return this.answered(task, hook, report);
      case 'StopFailure':
        this.note(task, report);
        state('idle');
        task.state = 'ended';
        return report.add(task, 'mission.failed', null, {
          payload: {
            error: {
              code: (text(all.error) || 'error').slice(0, LIMITS.shortText),
              message: `Claude Code could not go on: ${text(all.error_details) || text(all.error) || 'no details'}`,
            },
          },
        });
      case 'Interrupt':
        return this.end(task, report, true);
    }
  }

  /**
   * Collects what Claude Code writes. Before a step it often says what it is about to do and why. In a
   * terminal, that can arrive after the step has begun. Helpers do not report what they write.
   */
  private wrote(task: Task, hook: Hook, keeps: Keeps, report: Report) {
    const { message_id, index, final, delta } = hook.all;
    const id = text(message_id);
    if (hook.helper || !keeps.messageContent || !id || typeof index !== 'number') return;
    if (task.state !== 'running' || id === task.written) return;
    if (task.writing && task.writing.id !== id) this.note(task, report);
    const writing = (task.writing ??= {
      id,
      pieces: [],
      length: null,
      since: report.now,
      before: task.calledAt,
    });
    writing.pieces[index] = text(delta);
    if (final === true) writing.length = index + 1;
    if (isWhole(writing) && writing.before !== null) this.note(task, report);
  }

  /** Shows what was written before a step, and in front of it. */
  private note(task: Task, report: Report) {
    const { writing } = task;
    if (!writing) return;
    task.writing = null;
    task.written = writing.id;
    const words = writing.pieces.join('').trim();
    if (!words) return;
    report.add(task, 'agent.status.changed', CLAUDE, {
      at: Math.min(writing.since, (writing.before ?? Infinity) - 1),
      payload: { status: 'thinking', ...worded(words) },
    });
  }

  private called(task: Task, hook: Hook, agent: string, report: Report) {
    const { tool, callId } = hook;
    const input = isObject(hook.all.tool_input) ? hook.all.tool_input : {};
    if (STARTS_HELPER.has(tool)) {
      const type = text(input.subagent_type) || 'general-purpose';
      task.requests.set(callId, { tool, agent, type, prompt: text(input.prompt), helper: null });
      return;
    }
    if (CHANGES_FILES.has(tool)) task.changes++;
    const given = toolInput(hook);
    task.open.set(callId, { tool, agent });
    report.add(task, 'agent.tool.called', agent, {
      payload: {
        toolName: tool.slice(0, LIMITS.shortText),
        toolCallId: callId,
        ...fitted('toolInput', given),
        ...(given !== undefined && { fingerprint: this.fingerprint(task, given) }),
      },
    });
    if (ASKS_PERSON.has(tool))
      report.add(task, 'agent.status.changed', agent, { payload: { status: 'waiting' } });
  }

  private fingerprint(task: Task, input: unknown): string {
    return createHmac('sha256', this.salt)
      .update(`${task.changes} ${normaliseForFingerprint(input)}`)
      .digest('hex')
      .slice(0, 32);
  }

  private returned(task: Task, hook: Hook, agent: string, report: Report) {
    const { tool, callId, all } = hook;
    if (STARTS_HELPER.has(tool)) {
      // Now it is certain which helper it was, if several of the same kind began together.
      const id = isObject(all.tool_response) ? text(all.tool_response.agentId) : '';
      const request = task.requests.get(callId);
      const helper = task.helpers.get(id);
      if (request && id) request.helper = id;
      if (request && helper) this.introduce(task, callId, request, helper, report);
      // The report of a helper that was waited for is the result of this call.
      if (helper?.state === 'done') helper.state = 'delivered';
      if (!id) task.requests.delete(callId);
      return;
    }
    task.open.delete(callId);
    const { duration_ms: took } = all;
    report.add(task, 'agent.tool.completed', agent, {
      payload: {
        toolName: tool.slice(0, LIMITS.shortText),
        toolCallId: callId,
        ...(typeof took === 'number' && took >= 0 && { durationMs: Math.round(took) }),
        ...fitted('toolOutput', toolOutput(all.tool_response)),
      },
    });
  }

  private failed(
    task: Task,
    callId: string,
    report: Report,
    error: { code: string; message: string },
  ) {
    task.requests.delete(callId);
    const call = task.open.get(callId);
    if (!call) return;
    task.open.delete(callId);
    report.add(task, 'agent.tool.completed', call.agent, {
      payload: { toolName: call.tool.slice(0, LIMITS.shortText), toolCallId: callId, error },
    });
  }

  // --- Helpers -----------------------------------------------------------------------------------

  private helper(task: Task, { id, type }: { id: string; type: string }, report: Report): Helper {
    const known = task.helpers.get(id);
    if (known) return known;
    // Helpers of one kind keep their name in every mission, so the app can show their history.
    const taken = new Set([...task.helpers.values()].map((helper) => helper.agent));
    const name = plain(type);
    const first = name === USER_ID || name === CLAUDE ? `helper-${name}` : name;
    let [agent, agentName] = [first, type];
    for (let n = 2; taken.has(agent); n++) [agent, agentName] = [`${first}-${n}`, `${type} ${n}`];
    const helper: Helper = { agent, caller: null, startedAt: report.now, state: 'working' };
    task.helpers.set(id, helper);
    report.add(task, 'agent.registered', agent, {
      payload: { agentName: agentName.slice(0, LIMITS.shortText), role: 'Helper' },
    });
    const requests = [...task.requests];
    const certain = requests.filter(([, request]) => request.helper === id);
    const fitting = certain.length
      ? certain
      : requests.filter(([, request]) => request.helper === null && request.type === type);
    if (fitting.length === 1) this.introduce(task, ...fitting[0]!, helper, report);
    report.add(task, 'agent.status.changed', agent, { payload: { status: 'thinking' } });
    return helper;
  }

  /** Says who asked a helper for what. */
  private introduce(task: Task, callId: string, request: Request, helper: Helper, report: Report) {
    task.requests.delete(callId);
    if (helper.caller) return;
    helper.caller = request.agent;
    report.say(task, request.agent, helper.agent, request.prompt, helper.startedAt);
  }

  private helperDone(task: Task, hook: Hook, report: Report) {
    const { id } = hook.helper ?? { id: '' };
    const helper = task.helpers.get(id);
    if (!helper) return;
    helper.state = 'done';
    task.running.delete(id);
    const [[callId, request] = []] = task.requests.size === 1 ? [...task.requests] : [];
    if (callId && request && !helper.caller) this.introduce(task, callId, request, helper, report);
    if (helper.caller)
      report.say(task, helper.agent, helper.caller, text(hook.all.last_assistant_message));
    report.add(task, 'agent.completed', helper.agent);
  }

  // --- The end -----------------------------------------------------------------------------------

  private answered(task: Task, hook: Hook, report: Report) {
    const answer = text(hook.all.last_assistant_message);
    // The answer was also written piece by piece, and is only shown once. A piece can still be missing.
    const { writing } = task;
    if (writing?.pieces.every((piece) => bare(answer).includes(bare(piece)))) {
      task.writing = null;
      task.written = writing.id;
    } else this.note(task, report);
    if (answer) report.say(task, CLAUDE, USER_ID, answer);
    const running = helpersStillRunning(hook.all.background_tasks);
    task.running = new Set(running.filter((id) => task.helpers.get(id)?.state === 'working'));
    // An earlier task whose helpers are done was finished together with this one.
    for (const other of this.tasksOf(task.projectId, task.session))
      if (other !== task && other.state === 'waiting' && other.running.size === 0)
        this.end(other, report);
    // The reports of helpers reach Claude Code one by one, each as a message of its own.
    const missing = [...task.helpers.values()].some((helper) => helper.state === 'done');
    if (task.running.size === 0 && !missing) return this.end(task, report);
    task.state = 'waiting';
    task.settleAt = task.running.size === 0 ? report.now + DELIVERY_MS : null;
    report.add(task, 'agent.status.changed', CLAUDE, { payload: { status: 'waiting' } });
  }

  private end(task: Task, report: Report, stopped = false) {
    if (task.state === 'ended') return;
    this.note(task, report);
    const wasRunning = task.state === 'running';
    task.state = 'ended';
    task.settleAt = null;
    const error = { code: INTERRUPTED, message: 'Stopped by the user' };
    if (stopped) {
      for (const callId of [...task.open.keys()]) this.failed(task, callId, report, error);
      report.add(task, 'agent.paused', CLAUDE, { payload: { error } });
    } else if (wasRunning || task.running.size === 0) report.add(task, 'agent.completed', CLAUDE);
    task.open.clear();
    report.add(task, 'mission.completed', null, stopped ? { payload: { error } } : {});
  }
}

/** The events that come out of one step. */
class Report {
  readonly events: MissionglassEvent[] = [];

  constructor(
    private readonly projectId: string,
    private readonly model: string | undefined,
    readonly now: number,
  ) {}

  add(
    task: Task,
    eventType: AgentEventType,
    agentId: string | null,
    more: { receiver?: string; payload?: EventPayload; at?: number } = {},
  ) {
    const { model } = this;
    const isAgent = agentId !== null && agentId !== USER_ID;
    this.events.push({
      schemaVersion: SCHEMA_VERSION,
      eventId: `claude-${randomUUID()}`,
      eventType,
      occurredAt: new Date(more.at ?? this.now).toISOString(),
      projectId: this.projectId,
      missionId: task.missionId,
      ...(agentId !== null && { agentId }),
      ...(more.receiver && { receiverAgentId: more.receiver }),
      ...(isAgent && { framework: 'claude-code' }),
      ...(isAgent && model && { model: model.slice(0, LIMITS.shortText) }),
      ...(more.payload && { payload: more.payload }),
    });
  }

  say(task: Task, from: string, receiver: string, words: string, at?: number) {
    this.add(task, 'agent.message.sent', from, {
      receiver,
      ...(at !== undefined && { at }),
      payload: worded(words),
    });
  }
}

const worded = (words: string): EventPayload => ({
  ...(words && { message: words.slice(0, LIMITS.messageLength) }),
  ...(words.length > LIMITS.messageLength && { truncated: ['message'] }),
});
const bare = (words: string) => words.replace(/\s+/g, '');
const isWhole = ({ pieces, length }: Writing) =>
  length !== null && Object.keys(pieces).length === length;

/** Only the first line, if the project does not keep what tools return: the rest can be output. */
function reason(error: string, keeps: Keeps): string {
  const shown = keeps.toolOutputs ? error : error.split('\n', 1)[0]!.slice(0, 200);
  return shown.slice(0, LIMITS.errorLength);
}

const plain = (name: string) =>
  name
    .replace(/[^A-Za-z0-9._:-]+/g, '-')
    .replace(/^[._:-]+|[._:-]+$/g, '')
    .slice(0, 100) || 'helper';
