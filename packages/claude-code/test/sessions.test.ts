import { describe, expect, it } from 'vitest';
import { LIMITS, type MissionglassEvent } from '@missionglass/event-protocol';
import { ClaudeCode } from '../src/index';
import { ALL, START, story, translate } from './helpers';

type More = Record<string, unknown>;
const step = (hook_event_name: string, more: More = {}) => ({
  session_id: 's1',
  prompt_id: 'p1',
  cwd: '/home/ada/tea-shop',
  hook_event_name,
  ...more,
});
const ask = (prompt: string, more: More = {}) => step('UserPromptSubmit', { prompt, ...more });
const use = (tool_name: string, tool_use_id: string, tool_input: unknown, more: More = {}) =>
  step('PreToolUse', { tool_name, tool_use_id, tool_input, ...more });
const got = (tool_name: string, tool_use_id: string, tool_response: unknown, more: More = {}) =>
  step('PostToolUse', { tool_name, tool_use_id, tool_response, ...more });
const stop = (last_assistant_message: string, more: More = {}) =>
  step('Stop', { last_assistant_message, background_tasks: [], ...more });
const helper = (agent_id: string, agent_type = 'Explore') => ({ agent_id, agent_type });
const notice = (id: string) =>
  `<task-notification>\n<task-id>${id}</task-id>\n</task-notification>`;
const running = (id: string) => ({ id, type: 'subagent', status: 'running' });

const ofType = (events: MissionglassEvent[], type: string) =>
  events.filter((event) => event.eventType === type);
const output = (response: unknown) =>
  ofType(translate([use('T', '1', {}), got('T', '1', response)]), 'agent.tool.completed')[0]!
    .payload!;

describe('helpers in the background', () => {
  const started = { isAsync: true, agentId: 'h1' };
  const begin = [
    ask('Look around'),
    use('Agent', '1', { subagent_type: 'Explore', prompt: 'Look' }),
    got('Agent', '1', started),
    step('SubagentStart', helper('h1')),
  ];
  const done = step('SubagentStop', { ...helper('h1'), last_assistant_message: 'A shop' });
  const next = { prompt_id: 'p2' };

  it('waits for a report that is on its way, but not for ever', () => {
    const claude = new ClaudeCode(() => false);
    const events = translate([...begin, done, stop('Wait')], ALL, claude);
    expect(ofType(events, 'mission.completed')).toEqual([]);
    const last = START + (begin.length + 1) * 1000;
    expect(claude.settle(last + 4_000)).toEqual([]);
    const late = claude.settle(last + 5_000).map((event) => event.eventType);
    expect(late).toEqual(['agent.completed', 'mission.completed']);
    expect(claude.settle(last + 60_000)).toEqual([]);
  });

  it('is done at once when the report has arrived', () => {
    const claude = new ClaudeCode(() => false);
    const report = ask('<agent-message from="h1">\nA shop\n</agent-message>', next);
    const events = translate(
      [...begin, done, stop('Wait'), report, stop('A shop', next)],
      ALL,
      claude,
    );
    expect(story(events).slice(-2)).toEqual(['Claude Code → User: A shop', 'mission.completed']);
    expect(new Set(events.map((event) => event.missionId)).size).toBe(1);
    expect(claude.settle(START + 1e6)).toEqual([]);
  });

  it('stay with their task when the person writes again', () => {
    const events = translate([
      ...begin,
      stop('Wait', { background_tasks: [running('h1')] }),
      ask('And now?', next),
      use('Read', '2', { file_path: 'shop.js' }, { ...helper('h1'), ...next }),
    ]);
    const missions = [...new Set(events.map((event) => event.missionId))];
    expect(missions).toHaveLength(2);
    expect(events.at(-1)).toMatchObject({ missionId: missions[0], agentId: 'Explore' });
  });

  it('say nothing after they are done', () => {
    const rest = [
      step('PreToolUse', { ...helper('h1'), tool_name: 'SubagentHandback', tool_use_id: '9' }),
      done,
      step('PostToolUse', { ...helper('h1'), tool_name: 'SubagentHandback', tool_use_id: '9' }),
      step('PostToolBatch', { ...helper('h1'), tool_calls: [] }),
    ];
    const events = translate([...begin, ...rest]);
    expect(events.at(-1)).toMatchObject({ eventType: 'agent.completed' });
    expect(JSON.stringify(events)).not.toContain('Handback');
  });
});

describe('what belongs to a task', () => {
  it('shows nothing for a session in which nobody asked for anything', () => {
    expect(translate([step('SessionStart'), step('Notification'), step('SessionEnd')])).toEqual([]);
  });

  it('begins in the middle, if it was turned on during a task', () => {
    const events = translate([use('Read', '1', { file_path: '/etc/hosts' }), stop('Done.')]);
    expect(story(events)).toEqual([
      '# Work in tea-shop',
      'Claude Code uses Read: /etc/hosts',
      'Claude Code → User: Done.',
      'mission.completed',
    ]);
  });

  it('goes on with a mission from before the server was started again', () => {
    const claude = new ClaudeCode(() => true);
    expect(story(translate([use('Read', '1', {}), stop('Done.')], ALL, claude))[0]).toMatch(/uses/);
  });

  it('leaves out what an editor adds to a message', () => {
    const [begun] = translate([
      ask('<ide_opened_file>The user opened /home/ada/secret.txt</ide_opened_file>Fix the price'),
    ]);
    expect(begun!.payload!.goal).toBe('Fix the price');
  });

  it('ends the last task when a new message takes its place, or the session ends', () => {
    const events = translate([
      ask('One'),
      ask('Two', { prompt_id: 'p2' }),
      step('SessionEnd', { prompt_id: 'p2' }),
    ]);
    expect(story(events).filter((line) => !line.includes('→'))).toEqual([
      '# One',
      'mission.completed',
      '# Two',
      'mission.completed',
    ]);
  });

  it('says why it could not go on', () => {
    const events = translate([ask('Hi'), step('StopFailure', { error: 'rate_limit' })]);
    expect(story(events).at(-1)).toBe('mission.failed Claude Code could not go on: rate_limit');
  });

  it('keeps projects and sessions apart, and forgets a project', () => {
    const claude = new ClaudeCode(() => false);
    const goals = (project: string, body: unknown) =>
      ofType(claude.read(project, body, ALL, START), 'mission.started').length;
    expect(goals('a', ask('Hi'))).toBe(1);
    expect(goals('b', ask('Hi'))).toBe(1);
    expect(goals('a', ask('Hi'))).toBe(0);
    claude.forget('a');
    expect(goals('b', ask('Hi'))).toBe(0);
    expect(goals('a', ask('Hi'))).toBe(1);
  });

  it.each([null, 'text', [], {}, { hook_event_name: 'Stop' }, { session_id: 1 }])(
    'ignores %j',
    (body) => expect(translate([body as unknown as More])).toEqual([]),
  );
});

describe('helpers', () => {
  const starts = (id: string, prompt: string) =>
    use('Agent', id, { prompt, subagent_type: 'Explore' });

  it('waits until it is certain who was asked for what', () => {
    const events = translate([
      ask('Look around'),
      starts('1', 'Find A'),
      starts('2', 'Find B'),
      step('SubagentStart', helper('second')),
      step('SubagentStart', helper('first')),
      got('Agent', '1', { agentId: 'first' }),
      got('Agent', '2', { agentId: 'second' }),
    ]);
    expect(story(events).slice(2)).toEqual([
      'Claude Code → Explore: Find B',
      'Claude Code → Explore 2: Find A',
    ]);
    // The message is dated when the helper began, not when that became certain.
    const [asked] = ofType(events, 'agent.message.sent').slice(1);
    expect(asked!.occurredAt).toBe(new Date(START + 4000).toISOString());
  });

  it('knows a helper that was started by another helper', () => {
    const events = translate([
      ask('Look around'),
      starts('1', 'Find A'),
      step('SubagentStart', helper('one')),
      use('Agent', '2', { prompt: 'Read A', subagent_type: 'reader' }, helper('one')),
      step('SubagentStart', helper('two', 'reader')),
      step('SubagentStop', { ...helper('two', 'reader'), last_assistant_message: 'A is 1' }),
    ]);
    expect(story(events).slice(3)).toEqual([
      'Explore → reader: Read A',
      'reader → Explore: A is 1',
    ]);
  });

  it('ends a task whose helper reported into the next one', () => {
    const events = translate([
      ask('One'),
      starts('1', 'Find A'),
      step('SubagentStart', helper('a')),
      stop('It is on its way.', { background_tasks: [running('a')] }),
      ask('Two', { prompt_id: 'p2' }),
      step('SubagentStop', { ...helper('a'), last_assistant_message: 'Found A' }),
      stop('A was found, too.', { prompt_id: 'p2' }),
    ]);
    const ended = ofType(events, 'mission.completed').map((event) => event.missionId);
    expect(ended.sort()).toEqual(['claude-p1', 'claude-p2']);
  });

  it('does not wait for a server that runs in the background', () => {
    const shell = { id: 'b1', type: 'shell', status: 'running' };
    expect(
      story(translate([ask('Start it'), stop('Up.', { background_tasks: [shell] })])).at(-1),
    ).toBe('mission.completed');
    const later = translate([ask(notice('b1'), { prompt_id: 'p2' }), stop('It ended.')]);
    expect(story(later)[0]).toBe('# Background work in tea-shop');
    expect(JSON.stringify(later)).not.toContain('task-notification');
  });
});

describe('what Claude Code writes before a step', () => {
  const write = (message_id: string, delta: string, index = 0, final = true) =>
    step('MessageDisplay', { message_id, delta, index, final });
  const told = (...steps: More[]) => story(translate([ask('Hi'), ...steps])).slice(2);
  const look = [use('Read', '1', { file_path: 'a' }), step('PostToolBatch', { tool_calls: [] })];

  it('is a note, whatever order its pieces come in', () => {
    const pieces = [
      write('m', 'three', 2),
      write('m', 'one\n', 0, false),
      write('m', 'two\n', 1, false),
    ];
    const expected = ['Claude Code notes: one\ntwo\nthree', 'Claude Code uses Read: a'];
    expect(told(...pieces, ...look)).toEqual(expected);
    // Also when the step has begun, or is over.
    expect(told(look[0]!, ...pieces)).toEqual(expected);
    expect(told(pieces[0]!, look[0]!, pieces[1]!, look[1]!, pieces[2]!)).toEqual(expected);
  });

  it('is shown once if it is the answer', () => {
    const answer = 'Done.\n\nAll is well.';
    const end = ['Claude Code → User: ' + answer, 'mission.completed'];
    const first = write('m', 'Done.\n\n', 0, false);
    const last = write('m', 'All is well.', 1);
    expect(told(first, last, stop(answer))).toEqual(end);
    expect(told(first, stop(answer), last)).toEqual(end);
    expect(told(last, stop(answer), first)).toEqual(end);
    expect(told(stop(answer), first, last)).toEqual(end);
  });

  it('is not lost when no step follows', () => {
    const half = write('m', 'I look at the tea first', 0, false);
    expect(told(half, step('Interrupt'))[0]).toBe('Claude Code notes: I look at the tea first');
    expect(told(half, step('StopFailure'))[0]).toBe('Claude Code notes: I look at the tea first');
    expect(told(...look, write('m', 'Late'), write('n', 'Done.'), stop('Done.')).slice(1)).toEqual([
      'Claude Code notes: Late',
      'Claude Code → User: Done.',
      'mission.completed',
    ]);
  });

  it('is dropped if the project keeps no messages', () => {
    const steps = [ask('Hi'), write('m', 'secret'), ...look];
    const events = translate(steps, { messageContent: false, toolOutputs: false });
    expect(events).toHaveLength(translate([ask('Hi'), ...look]).length);
    expect(JSON.stringify(events)).not.toContain('secret');
  });
});

describe('tools', () => {
  it('waits for the person when they have to decide', () => {
    const states = (steps: More[]) =>
      ofType(translate(steps), 'agent.status.changed').map((event) => event.payload!.status);
    expect(states([ask('Hi'), use('Bash', '1', {}), step('PermissionRequest')])).toEqual([
      'thinking',
      'waiting',
    ]);
    expect(states([ask('Hi'), use('AskUserQuestion', '1', {})])).toEqual(['thinking', 'waiting']);
  });

  it('shows what a person wants to read of a result', () => {
    const patch = { originalFile: 'all of it', structuredPatch: [{ lines: ['-a', '+b'] }] };
    expect(output({ stdout: 'ok', stderr: 'careful' }).toolOutput).toBe('ok\ncareful');
    expect(output(patch).toolOutput).toBe('-a\n+b');
    expect(output({ type: 'text', file: { content: 'tea' } }).toolOutput).toBe('tea');
    expect(output({ type: 'image', file: { base64: 'AAAA' } }).toolOutput).not.toContain('AAAA');
    expect(output([{ type: 'text', text: 'Sunny' }]).toolOutput).toBe('Sunny');
    expect(output({ originalFile: 'all of it', count: 1 }).toolOutput).toEqual({ count: 1 });
  });

  it('keeps the name of a file when its content is too large', () => {
    const input = { file_path: '/home/ada/tea-shop/big.txt', content: 'x'.repeat(50_000) };
    const [called] = ofType(translate([use('Write', '1', input)]), 'agent.tool.called');
    expect(called!.payload!.toolInput).toMatchObject({ file_path: 'big.txt' });
    expect(called!.payload!.truncated).toEqual(['toolInput']);
    expect(JSON.stringify(called!.payload!.toolInput).length).toBeLessThan(LIMITS.toolPayloadBytes);
  });

  it('does not take the same tests after a change for a loop', () => {
    const test = (id: string) => use('Bash', id, { command: 'npm test' });
    const calls = ofType(
      translate([test('1'), test('2'), use('Edit', '3', { file_path: 'a' }), test('4')]),
      'agent.tool.called',
    ).map((event) => event.payload!.fingerprint);
    expect(calls[0]).toBe(calls[1]);
    expect(calls[3]).not.toBe(calls[0]);
  });

  it('keeps output out of the reason, if the project does not keep it', () => {
    const failed = step('PostToolUseFailure', {
      tool_use_id: '1',
      error: 'Exit code 1\nmy private notes',
    });
    const keeps = { messageContent: true, toolOutputs: false };
    expect(story(translate([use('Bash', '1', {}), failed], keeps)).at(-1)).toBe(
      'Bash failed (error): Exit code 1',
    );
  });
});
