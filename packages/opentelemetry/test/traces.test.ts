import { describe, expect, it } from 'vitest';
import { parseEvent } from '@missionglass/event-protocol';
import { Traces, type Span } from '../src/index';
import { agent, chat, span, story, texts, tool, translate } from './helpers';

const read = (...spans: Span[]) => translate([spans]);

describe('who spoke to whom', () => {
  it('follows a workflow in which two agents work side by side', () => {
    const events = read(
      span(1, null, [0, 9], { 'gen_ai.operation.name': 'invoke_workflow' }),
      span(2, 1, [0, 2], agent('Planner')),
      span(3, 2, [0, 2], chat('Plan a trip', 'One finds hotels, one finds trains')),
      span(4, 1, [2, 6], agent('Hotels')),
      span(5, 4, [2, 6], chat('…', 'Hotel Sea View')),
      span(6, 1, [2, 5], agent('Trains')),
      span(7, 6, [2, 5], chat('…', 'The 9:40 train')),
      span(8, 1, [6, 9], agent('Writer')),
      span(9, 8, [6, 9], chat('…', 'Your trip is ready')),
    );
    expect(story(events).sort()).toEqual(
      [
        'User → Planner: Plan a trip',
        'Planner → Hotels: One finds hotels, one finds trains',
        'Planner → Trains: One finds hotels, one finds trains',
        'Trains → Writer: The 9:40 train',
        'Hotels → Writer: Hotel Sea View',
        'Writer → User: Your trip is ready',
        'mission.completed',
      ].sort(),
    );
  });

  it('claims no conversation between agents that one program asks in turn', () => {
    const events = read(
      span(1, null, [0, 4]),
      span(2, 1, [0, 2], agent('Poet')),
      span(3, 2, [0, 2], chat('Write a poem', 'Roses are red, violets are blue')),
      span(4, 1, [2, 4], agent('Lawyer')),
      span(5, 4, [2, 4], chat('Check this contract', 'It is fine')),
    );
    expect(story(events)).toEqual([
      'User → Poet: Write a poem',
      'Poet → User: Roses are red, violets are blue',
      'User → Lawyer: Check this contract',
      'Lawyer → User: It is fine',
      'mission.completed',
    ]);
  });

  it('recognises the words of one agent in what the next one is given', () => {
    const poem = 'Roses are red, violets are blue';
    const events = read(
      span(1, null, [0, 4]),
      span(2, 1, [0, 2], agent('Poet')),
      span(3, 2, [0, 2], chat('Write a poem', poem)),
      span(4, 1, [2, 4], agent('Critic')),
      span(5, 4, [2, 4], chat(`Review this poem: ${poem}`, 'Not very original')),
    );
    expect(story(events)).toEqual([
      'User → Poet: Write a poem',
      `Poet → Critic: ${poem}`,
      'Critic → User: Not very original',
      'mission.completed',
    ]);
  });

  it('follows the official example of a transfer that passes control', () => {
    const transfer = {
      ...tool('transfer_to_agent_b'),
      'gen_ai.agent.name': 'agent-a',
      'gen_ai.transfer.mode': 'pass_control',
      'gen_ai.transfer.target.name': 'agent-b',
    };
    const events = read(
      span(1, null, [0, 4], { 'gen_ai.operation.name': 'invoke_runner' }),
      span(2, 1, [0, 2], agent('agent-a')),
      span(3, 2, [1, 2], transfer),
      span(4, 1, [2, 4], agent('agent-b')),
    );
    expect(story(events)).toEqual([
      'User → agent-a: (withheld)',
      'agent-a hands over to agent-b',
      'agent-b → User: (withheld)',
      'mission.completed',
    ]);
  });

  it('never puts the words of a person into the mouth of an agent', () => {
    const events = read(
      span(1, null, [0, 4], agent('Lead', { 'gen_ai.input.messages': texts('user', 'My secret') })),
      span(2, 1, [0, 1], chat('My secret', 'Let me ask')),
      span(3, 1, [1, 3], agent('Helper')),
      span(4, 3, [1, 3], chat('My secret', 'Done')),
    );
    expect(story(events)).toEqual([
      'User → Lead: My secret',
      'Lead → Helper: (no text)',
      'Helper → Lead: Done',
      'Lead → User: Let me ask',
      'mission.completed',
    ]);
  });

  it('says nothing about a caller that it cannot be sure of', () => {
    // The second agent ran while the first one used a tool. Without texts, that can be chance.
    const events = read(
      span(1, null, [0, 9], { 'gen_ai.operation.name': 'invoke_workflow' }),
      span(2, 1, [0, 9], agent('Lead')),
      span(3, 2, [1, 8], tool('ask')),
      span(4, 1, [2, 7], agent('Helper')),
    );
    expect(story(events)).toEqual([
      'User → Lead: (withheld)',
      'Lead uses ask',
      'Lead → User: (withheld)',
      'mission.completed',
    ]);
  });
});

describe('who counts as an agent', () => {
  it('leaves out a team that only runs its members', () => {
    const events = read(
      span(1, null, [0, 4], agent('Pipeline')),
      span(2, 1, [0, 2], agent('First')),
      span(3, 2, [0, 2], chat('Go', 'The first result')),
      span(4, 1, [2, 4], agent('Second')),
      span(5, 4, [2, 4], chat('…', 'The end')),
    );
    expect(story(events)).toEqual([
      'User → First: Go',
      'First → Second: The first result',
      'Second → User: The end',
      'mission.completed',
    ]);
  });

  it('shows a program that only records its model calls as one agent', () => {
    const service = { service: 'shop-bot' };
    const events = read(
      span(1, null, [0, 9], {}, { ...service, name: 'POST /chat' }),
      span(
        2,
        1,
        [0, 2],
        chat('Where is my order?', '', { 'gen_ai.output.messages': '[]' }),
        service,
      ),
      span(3, 1, [2, 4], tool('find_order', '{"id":7}', 'late'), service),
      span(4, 1, [4, 9], chat('Where is my order?', 'It is late, sorry.'), service),
    );
    expect(story(events)).toEqual([
      'User → shop-bot: Where is my order?',
      'shop-bot uses find_order',
      'shop-bot → User: It is late, sorry.',
      'mission.completed',
    ]);
  });

  it('shows a single model call without anything around it', () => {
    expect(story(read(span(1, null, [0, 1], chat('Hi', 'Hello'))))).toEqual([
      'User → Agent: Hi',
      'Agent → User: Hello',
      'mission.completed',
    ]);
  });

  it('keeps an agent that is called "user" apart from the person', () => {
    const [ids] = [read(span(1, null, [0, 1], agent('user'))).map((e) => e.agentId)];
    expect(new Set(ids)).toEqual(
      new Set([undefined, 'user', expect.stringMatching(/^user-\w{8}$/)]),
    );
  });

  it('ignores traces that have nothing to do with agents', () => {
    expect(
      read(
        span(1, null, [0, 3], {}, { name: 'GET /' }),
        span(2, 1, [1, 2], { 'db.system': 'postgresql' }),
        span(3, 1, [2, 3], tool('a tool that a server offers')),
      ),
    ).toEqual([]);
  });

  it('counts tokens once when two libraries record the same call', () => {
    const usage = { 'gen_ai.usage.input_tokens': 10, 'gen_ai.usage.output_tokens': 3 };
    const events = read(
      span(1, null, [0, 9], agent('Solo', usage)),
      span(2, 1, [1, 8], chat('Hi', 'Hello', usage)),
      span(3, 2, [2, 7], chat('Hi', 'Hello', usage)),
    );
    const counted = events.flatMap((e) => e.payload?.usage ?? []);
    expect(counted).toEqual([{ inputTokens: 10, outputTokens: 3 }]);
  });
});

describe('failures', () => {
  const thrown = (type: string, message: string): Partial<Span> => ({
    failed: true,
    statusMessage: `${type}: ${message}\nTraceback…`,
    events: [
      {
        name: 'exception',
        attributes: new Map([
          ['exception.type', type],
          ['exception.message', message],
        ]),
      },
    ],
  });

  it('shows where a run failed', () => {
    const problem = thrown('openai.RateLimitError', 'Too many requests');
    const events = read(
      span(1, null, [0, 4], agent('Solo'), problem),
      span(2, 1, [0, 1], tool('search', '{"q":"x"}'), thrown('TimeoutError', 'No answer')),
      span(3, 1, [1, 4], chat('Hi', '', { 'gen_ai.output.messages': '[]' }), problem),
    );
    expect(story(events)).toEqual([
      'User → Solo: Hi',
      'Solo uses search',
      'Solo fails: Too many requests',
      'mission.failed',
    ]);
    const done = events.find((e) => e.eventType === 'agent.tool.completed');
    expect(done?.payload?.error).toEqual({ code: 'TimeoutError', message: 'No answer' });
    expect(events.some((e) => e.eventType === 'agent.completed')).toBe(false);
  });

  it('does not blame an agent that managed the second time', () => {
    const events = read(
      span(1, null, [0, 4], { 'gen_ai.operation.name': 'invoke_workflow' }),
      span(2, 1, [0, 1], agent('Solo'), thrown('ValueError', 'Bad luck')),
      span(3, 1, [2, 4], agent('Solo')),
    );
    expect(events.filter((e) => e.agentId === 'Solo').at(-1)?.eventType).toBe('agent.completed');
  });

  it('does not take a pause of LangGraph for a failure', () => {
    const events = read(
      span(1, null, [0, 4], agent('Solo'), thrown('GraphInterrupt', 'Waiting for approval')),
    );
    expect(events.at(-1)?.eventType).toBe('mission.completed');
  });
});

describe('a run that is still going on', () => {
  const root = span(1, null, [0, 9], agent('Lead'));
  const call = span(2, 1, [1, 2], tool('search', '{"q":"x"}', 'y'));

  it('shows a step as soon as it has ended, if the step names its agent', () => {
    const named = { ...tool('search', '{"q":"x"}', 'y'), 'gen_ai.agent.name': 'Lead' };
    expect(story(translate([[span(2, 1, [1, 2], named)]]))).toEqual(['Lead uses search']);
    expect(story(translate([[span(2, 1, [1, 2], named)], [root]]))).toEqual([
      'Lead uses search',
      'User → Lead: (withheld)',
      'Lead → User: (withheld)',
      'mission.completed',
    ]);
  });

  it('waits for the agent if it does not', () => {
    expect(translate([[call]])).toEqual([]);
    expect(story(translate([[call], [root]]))).toContain('Lead uses search');
  });

  it('reads a run after a short silence, or after a while if there is none', () => {
    const traces = new Traces();
    traces.add('p', [call, root], true, 0);
    expect(traces.read(400)).toEqual([]);
    expect(traces.read(500)).toHaveLength(1);
    expect(traces.read(9_000)).toEqual([]);

    const busy = new Traces();
    const step = (n: number) => span(n, null, [0, 1], agent('Lead'));
    for (let n = 1; n <= 30; n++) {
      busy.add('p', [step(n)], true, n * 100);
      expect(busy.read(n * 100)).toEqual([]);
    }
    busy.add('p', [step(31)], true, 3_100);
    expect(busy.read(3_100)).toHaveLength(1);
  });

  it('waits for the program that started the run, but not for ever', () => {
    const traces = new Traces();
    traces.add('p', [{ ...root, parentId: 'f'.repeat(16), remoteParent: true }], true, 0);
    expect(traces.read(14_000).flatMap((news) => story(news.events))).toEqual([]);
    const [news] = traces.read(15_000);
    expect(news?.projectId).toBe('p');
    expect(story(news!.events)).toContain('mission.completed');
    expect(traces.read(30_000)).toEqual([]);
  });

  it('keeps projects apart and forgets one whose data is deleted', () => {
    const traces = new Traces();
    traces.add('a', [call], true, 0);
    traces.add('b', [call], true, 0);
    traces.forget('a');
    traces.add('a', [root], true, 0);
    traces.add('b', [root], true, 0);
    const [a, b] = traces.read(1_000).map((news) => story(news.events));
    expect(a).not.toContain('Lead uses search');
    expect(b).toContain('Lead uses search');
  });

  it('forgets the oldest runs when there are too many', () => {
    const traces = new Traces();
    for (let n = 0; n <= 200; n++)
      traces.add('p', [{ ...root, traceId: String(n).padStart(32, '0') }], true, 0);
    expect(traces.read(1_000)).toHaveLength(200);
  });
});

describe('unusual input', () => {
  it('survives spans that name each other as parents', () => {
    expect(
      read(
        span(1, 2, [0, 1], agent('A')),
        span(2, 1, [0, 1], agent('B')),
        span(3, 3, [0, 1], chat('a', 'b')),
      ),
    ).toEqual([]);
  });

  it('stays within the limits of the protocol', () => {
    const long = 'x'.repeat(100_000);
    const events = read(
      span(1, null, [0, 9], agent(long), { failed: true, statusMessage: long, name: long }),
      span(2, 1, [1, 2], tool(long, JSON.stringify({ long }), long)),
      span(3, 1, [2, 9], chat(long, long, { 'gen_ai.request.model': long })),
      span(4, 1, [3, 4], agent('…!?')),
    );
    expect(events.length).toBeGreaterThan(8);
    for (const event of events) expect(parseEvent(event)).toMatchObject({ ok: true });
    const asked = events.find((e) => e.eventType === 'agent.message.sent');
    expect(asked?.payload).toMatchObject({ truncated: ['message'] });
  });

  it('leaves out instructions and reasoning', () => {
    const input = [
      { role: 'system', parts: [{ type: 'text', content: 'SECRET INSTRUCTIONS' }] },
      { role: 'user', parts: [{ type: 'text', content: 'Hi' }] },
    ];
    const output = [
      {
        role: 'assistant',
        parts: [
          { type: 'reasoning', content: 'SECRET THOUGHTS' },
          { type: 'text', content: 'Hello' },
        ],
      },
    ];
    const events = read(
      span(1, null, [0, 9], {
        'gen_ai.operation.name': 'chat',
        'gen_ai.system_instructions': 'SECRET INSTRUCTIONS',
        'gen_ai.input.messages': JSON.stringify(input),
        'gen_ai.output.messages': JSON.stringify(output),
      }),
    );
    expect(story(events)).toContain('Agent → User: Hello');
    expect(JSON.stringify(events)).not.toContain('SECRET');
  });

  it('handles a long run in reasonable time', () => {
    const spans = [span(1, null, [0, 9_000], agent('Lead'))];
    for (let i = 2; i < 4_000; i++)
      spans.push(span(i, 1, [i, i + 1], i % 2 ? chat('a', 'b') : tool('t', '{}', 'x')));
    const started = performance.now();
    const batches: Span[][] = [];
    for (let at = spans.length; at > 0; at -= 400)
      batches.push(spans.slice(Math.max(0, at - 400), at));
    expect(translate(batches).length).toBeGreaterThan(8_000);
    expect(performance.now() - started).toBeLessThan(5_000);
  });
});

describe('a call with a voice agent', () => {
  const livekit = { scope: 'livekit-agents' };
  const session = (to: number) =>
    span(
      1,
      null,
      [0, to],
      { 'gen_ai.operation.name': 'invoke_workflow' },
      {
        ...livekit,
        name: 'agent_session',
      },
    );
  const turn = (id: number, at: [number, number], asked?: string, answered?: string) =>
    span(
      id,
      1,
      at,
      agent('desk', {
        ...(asked !== undefined && { 'lk.pii.user_input': asked }),
        ...(answered !== undefined && { 'lk.pii.response.text': answered }),
      }),
      { ...livekit, name: 'agent_turn' },
    );
  const heard = (id: number, at: [number, number], words?: string) =>
    span(id, 1, at, words === undefined ? {} : { 'lk.pii.user_transcript': words }, {
      ...livekit,
      name: 'user_turn',
    });

  it('shows each turn while the call is going on', () => {
    const batches = [
      [turn(2, [0, 2], undefined, 'Hello, clinic.')],
      [turn(3, [4, 6], 'Monday please', 'Which day?')],
      [turn(4, [8, 9], 'Monday!', 'Booked.'), session(10)],
    ];
    const live = translate(batches.slice(0, 2));
    expect(story(live)).toEqual([
      'desk → User: Hello, clinic.',
      'User → desk: Monday please',
      'desk → User: Which day?',
    ]);
    const begun = live.filter((event) => event.eventType === 'mission.started');
    expect(begun.map((event) => event.payload?.goal)).toEqual(['Monday please']);
    const all = translate(batches);
    expect(all.filter((event) => event.eventType === 'mission.started')).toHaveLength(1);
    expect(story(all).slice(3)).toEqual([
      'User → desk: Monday!',
      'desk → User: Booked.',
      'mission.completed',
    ]);
  });

  it('names a call without quoting anybody, if the project does not store messages', () => {
    const [begun] = translate([[turn(2, [0, 2], 'It is about my knee', 'Yes?')]], false);
    expect(begun?.payload?.goal).toBe('Call with desk');
  });

  it('shows what the person said without getting an answer, and no noises', () => {
    const spans = [
      heard(2, [0, 1], 'Hello?'),
      heard(3, [2, 3]),
      heard(4, [4, 5], 'Is anybody there?'),
      turn(5, [4.5, 7], 'Is anybody there?', 'Yes, hello.'),
      heard(6, [8, 9], 'Yes'),
      session(10),
    ];
    expect(story(translate([spans]))).toEqual([
      'User → desk: Hello?',
      'User → desk: Is anybody there?',
      'desk → User: Yes, hello.',
      'User → desk: Yes',
      'mission.completed',
    ]);
  });

  it('does not repeat words that the program has changed or put together', () => {
    const spans = [
      heard(2, [0, 1], 'My number is'),
      heard(3, [2, 3], 'four two'),
      turn(4, [2.5, 5], 'My number is four two', 'Thank you.'),
      heard(5, [6, 7], 'monday'),
      turn(6, [6.5, 8], 'Monday (corrected)', 'Booked.'),
      session(9),
    ];
    expect(story(translate([spans]))).toEqual([
      'User → desk: My number is four two',
      'desk → User: Thank you.',
      'User → desk: Monday (corrected)',
      'desk → User: Booked.',
      'mission.completed',
    ]);
  });

  it('ends a call with its session, whether or not the end of the job arrives', () => {
    const job = span(9, null, [0, 1], {}, { ...livekit, name: 'job_entrypoint' });
    const inJob = { ...session(8), parentId: job.spanId };
    const summary = span(
      8,
      9,
      [9, 10],
      chat('Summarize this call.', 'A visit on Monday.'),
      livekit,
    );
    const call = [turn(2, [2, 7], 'Monday please', 'Booked.'), inJob];
    const expected = ['User → desk: Monday please', 'desk → User: Booked.', 'mission.completed'];
    expect(story(translate([call]))).toEqual(expected);
    expect(story(translate([[job], call, [summary]]))).toEqual(expected);
  });

  it('says why a tool failed', () => {
    const failed = span(
      3,
      2,
      [1, 2],
      {
        'lk.function_tool.name': 'book_slot',
        'lk.function_tool.is_error': true,
        'lk.pii.function_tool.output': 'calendar is down',
      },
      { ...livekit, name: 'function_tool' },
    );
    const events = translate([[failed, turn(2, [0, 3], 'Ten is fine', 'Sorry.'), session(4)]]);
    const done = events.find((event) => event.eventType === 'agent.tool.completed');
    expect(done?.payload).toMatchObject({
      toolName: 'book_slot',
      error: { code: 'tool_error', message: 'calendar is down' },
    });
  });

  it('keeps an agent that works inside a tool of the call apart from the caller', () => {
    const lookUp = { ...livekit, name: 'function_tool' };
    const spans = [
      span(5, 4, [2, 3], chat('Find a slot on Monday', 'Ten is free.')),
      span(4, 3, [2, 3], agent('calendar_agent')),
      span(3, 2, [1, 4], tool('ask_calendar', '{"question":"Find a slot on Monday"}'), lookUp),
      turn(2, [0, 6], 'Monday please', 'Ten is free on Monday.'),
      session(7),
    ];
    expect(story(translate([spans]))).toEqual([
      'User → desk: Monday please',
      'desk uses ask_calendar',
      'desk → calendar_agent: Find a slot on Monday',
      'calendar_agent → desk: Ten is free.',
      'desk → User: Ten is free on Monday.',
      'mission.completed',
    ]);
  });
});
