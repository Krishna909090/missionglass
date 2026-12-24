import type { EventPayload, StoredEvent } from '@missionglass/event-protocol/core';
import type { Project } from '@missionglass/shared';
import { describe, expect, it } from 'vitest';
import { eventLines, eventReason, median, projectLabel } from '../src/format';

it('finds the median of any number of values, in any order', () => {
  expect(median([])).toBeUndefined();
  expect(median([7])).toBe(7);
  expect(median([3600, 1300])).toBe(2450);
  expect(median([10, 9, 100])).toBe(10);
  expect(median([4, 1, 3, 2])).toBe(2.5);
});

describe('the lines of a step', () => {
  const event = (eventType: string, payload: EventPayload) =>
    ({ eventType, payload }) as unknown as StoredEvent;
  const called = (toolInput: unknown) => event('agent.tool.called', { toolName: 'T', toolInput });
  const done = (payload: EventPayload) => event('agent.tool.completed', payload);
  const test = called({ command: 'npm test\n', description: 'Run the tests' });

  it('shows a command, why it was run and what it printed', () => {
    expect(eventLines(test, test)).toBe('npm test');
    expect(eventReason(test)).toBe('Run the tests');
    expect(eventLines(done({ toolOutput: '\u001b[32mpass 2\u001b[0m\nfail 0\n' }), test)).toBe(
      'pass 2\nfail 0',
    );
  });

  it('shows what a command printed before it failed', () => {
    const failed = done({ error: { code: 'error', message: 'Exit code 1\nfail 2' } });
    expect(eventLines(failed, test)).toBe('Exit code 1\nfail 2');
  });

  it('keeps the beginning and the end of a long output, and says how much is missing', () => {
    const lines = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`);
    expect(eventLines(done({ toolOutput: lines.join('\n') }), test)!.split('\n')).toEqual([
      ...lines.slice(0, 3),
      '… 22 more lines …',
      ...lines.slice(-5),
    ]);
    const nine = lines.slice(0, 9).join('\n');
    expect(eventLines(done({ toolOutput: nine }), test)).toBe(nine);
  });

  it('shows which lines were changed, but not the content of files that were only read', () => {
    const edit = called({ file_path: 'a.js', old_string: 'a', new_string: 'b' });
    expect(eventLines(edit, edit)).toBeNull();
    expect(eventLines(done({ toolOutput: '-a\n+b' }), edit)).toBe('-a\n+b');
    expect(eventLines(done({ toolOutput: 'text' }), called({ file_path: 'a.js' }))).toBeNull();
  });

  it('shows nothing where nothing was kept', () => {
    const hidden = event('agent.tool.called', { toolName: 'Bash', withheld: ['toolInput'] });
    expect(eventLines(hidden, hidden)).toBeNull();
    expect(eventLines(done({ withheld: ['toolOutput'] }), hidden)).toBeNull();
    expect(eventLines(done({ toolOutput: 'text' }), undefined)).toBeNull();
    expect(eventLines(done({ toolOutput: ' \n' }), test)).toBeNull();
  });
});

it('tells projects with the same name apart by when they were used', () => {
  const now = Date.parse('2026-12-24T12:00:00Z');
  const project = (name: string, createdAt: string, lastEventAt: string | null) =>
    ({ name, createdAt, lastEventAt, isDemo: false }) as Project;
  const all = [
    project('Shop', '2026-12-24T09:00:00Z', null),
    project('Shop', '2026-12-24T09:30:00Z', '2026-12-24T11:55:00Z'),
    project('Other', '2026-12-24T09:30:00Z', '2026-12-24T11:55:00Z'),
  ];
  expect(all.map((one) => projectLabel(one, all, now))).toEqual([
    'Shop, not used, made 3 h ago',
    'Shop, used 5 min ago',
    'Other',
  ]);
});
