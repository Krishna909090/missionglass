import { describe, expect, it } from 'vitest';
import { parseEvent } from '@missionglass/event-protocol';
import { recording, story, translate } from './helpers';

/** Real sessions of Claude Code 2.1.356 to 2.1.358 in a small made-up shop. Only the folders are changed. */
const stories: Record<string, string[]> = {
  'fix-a-bug': [
    '# The tests fail. Run them with "node --test", find the bug in src',
    'User → Claude Code: The tests fail. Run them with "node --test"',
    'Claude Code uses Bash: node --test 2>&1 | tail -40; echo ---; cat',
    'Claude Code uses Bash: cat test/price.test.js',
    'Claude Code uses Edit: src/price.js',
    'Claude Code uses Bash: node --test 2>&1 | tail -12',
    'Claude Code → User: The bug in `src/price.js` was that `total` igno',
    'mission.completed',
  ],
  'two-helpers': [
    '# Start two general-purpose subagents at the same time: one says i',
    'User → Claude Code: Start two general-purpose subagents at the same',
    'Claude Code → general-purpose: In the repository at /home/ada/tea-s',
    'Claude Code → general-purpose 2: In the repository at /home/ada/tea',
    'general-purpose uses Read: src/price.js',
    'general-purpose 2 uses Read: test/price.test.js',
    'general-purpose → Claude Code: The `total` function in `src/price.j',
    'general-purpose 2 → Claude Code: It checks that `total()` from `src',
    'Claude Code → User: **src/price.js:** The `total` function returns ',
    'mission.completed',
  ],
  'not-allowed': [
    '# First run exactly this command with Bash: cat missing-file.txt .',
    'User → Claude Code: First run exactly this command with Bash: cat m',
    'Claude Code uses Bash: cat missing-file.txt',
    'Bash failed (error): Exit code 1\ncat: missing-file.txt: No such fil',
    'Claude Code uses Bash: curl -s http://127.0.0.1:9/',
    'Bash failed (not_run): This command requires approval',
    'Claude Code → User: The `cat missing-file.txt` command failed becau',
    'mission.completed',
  ],
  // The helper is done after Claude Code has answered. It then gets a message from itself.
  'helper-in-background': [
    '# Start one general-purpose subagent in the background (run_in_bac',
    'User → Claude Code: Start one general-purpose subagent in the backg',
    'Claude Code → general-purpose: Use the Bash tool to run the command',
    'Claude Code → User: The subagent has started in the background. It ',
    'general-purpose uses Bash: sleep 6',
    'general-purpose → Claude Code: Nap over',
    'Claude Code → User: The background subagent finished. It answered: ',
    'mission.completed',
  ],
  interrupted: [
    '# Run exactly this with Bash: sleep 20 . Then say done.',
    'User → Claude Code: Run exactly this with Bash: sleep 20 . Then say',
    'Claude Code uses Bash: sleep 20',
    'Bash failed (interrupted): Stopped by the user',
    'Claude Code paused: Stopped by the user',
    'mission.completed Stopped by the user',
    '# Never mind. Just say hello.',
    'User → Claude Code: Never mind. Just say hello.',
    'Claude Code → User: Hello! The `sleep 20` was interrupted before it',
    'mission.completed',
  ],
  // After each answer, Claude Code writes a proposal for the next message. That is not shown.
  'in-a-terminal': [
    '# Run npm test with Bash and tell me in one sentence how many pass',
    'User → Claude Code: Run npm test with Bash and tell me in one sent',
    'Claude Code uses Bash: npm test',
    'Claude Code → User: Both tests pass (2 of 2, 0 failures).',
    'mission.completed',
    '# Run the command sleep 26 with Bash, then say done.',
    'User → Claude Code: Run the command sleep 26 with Bash, then say d',
    'Claude Code uses Bash: sleep 26',
    'Bash failed (interrupted): Stopped by the user',
    'Claude Code paused: Stopped by the user',
    'mission.completed Stopped by the user',
    '# Say hello in one word.',
    'User → Claude Code: Say hello in one word.',
    'Claude Code → User: Hello',
    'mission.completed',
  ],
  // Run the way its VS Code extension does it. The message then says which file is open.
  'in-the-editor': [
    '# Run npm test and say in one sentence how many pass.',
    'User → Claude Code: Run npm test and say in one sentence how many',
    'Claude Code uses Bash: npm test 2>&1',
    'Claude Code → User: All 2 tests pass (0 failures).',
    'mission.completed',
    '# Use one general-purpose helper in the foreground to read src/pri',
    'User → Claude Code: Use one general-purpose helper in the foregrou',
    'Claude Code → general-purpose: In the project at /home/ada/tea-sho',
    'general-purpose uses Read: src/price.js',
    'general-purpose → Claude Code: Applies a 10% discount to an order',
    'Claude Code → User: src/price.js applies a 10% discount to an ord',
    'mission.completed',
  ],
  // Here a note can arrive after the step that it is about.
  'notes-in-a-terminal': [
    '# The tests fail. Before each step, say in one short sentence',
    'User → Claude Code: The tests fail. Before each step, say in one',
    'Claude Code notes: Running the tests first to see the failure.',
    'Claude Code uses Bash: npm test',
    'Claude Code notes: Next I',
    'Claude Code uses Read: test/price.test.js',
    'Claude Code uses Read: src/price.js',
    'Claude Code notes: The bug is in `src/price.js`: the discount',
    'Claude Code uses Edit: src/price.js',
    'Claude Code notes: Rerunning the tests to confirm the fix.',
    'Claude Code uses Bash: npm test',
    'Claude Code → User: The tests pass now: 2 of 2.',
    'mission.completed',
    '# Start one general-purpose helper that reads test/price.test.js',
    'User → Claude Code: Start one general-purpose helper that reads',
    'Claude Code → general-purpose: Before you read anything',
    'Claude Code → User: I',
    'general-purpose uses Read: test/price.test.js',
    'general-purpose → Claude Code: The test',
    'Claude Code → User: The helper',
    'mission.completed',
  ],
  'notes-in-the-editor': [
    '# The tests fail. Before each step, say in one short sentence',
    'User → Claude Code: The tests fail. Before each step, say in one',
    'Claude Code notes: I',
    'Claude Code uses Bash: npm test',
    'Bash failed (error): Exit code 1',
    'Claude Code notes: The test expects 1800 but gets 1600, so the',
    'Claude Code uses Read: test/price.test.js',
    'Claude Code uses Read: src/price.js',
    'Claude Code notes: The bug is the discount factor: 10% off',
    'Claude Code uses Edit: src/price.js',
    'Claude Code notes: Now I',
    'Claude Code uses Bash: npm test',
    'Claude Code → User: The tests now pass: 2 of 2.',
    'mission.completed',
    '# Start one general-purpose helper that reads test/price.test.js',
    'User → Claude Code: Start one general-purpose helper that reads',
    'Claude Code → general-purpose: Before you read anything',
    'Claude Code → User: The helper is still running',
    'general-purpose uses Read: test/price.test.js',
    'general-purpose → Claude Code: The test',
    'Claude Code → User: The helper',
    'mission.completed',
  ],
  // Version 2.1.358 starts helpers in the background and gets each report as a message of its own.
  'reports-one-by-one': [
    '# Use two general-purpose helpers at the same time: one reads src',
    'User → Claude Code: Use two general-purpose helpers at the same ti',
    'Claude Code → general-purpose: ',
    'Claude Code → general-purpose 2: ',
    'general-purpose uses Read: test/price.test.js',
    'general-purpose 2 uses Read: src/price.js',
    'Claude Code → User: Both helpers are running in parallel, and I',
    'general-purpose 2 → Claude Code: src/price.js exports a `total(it',
    'general-purpose → Claude Code: The file is a Node test suite (nod',
    'Claude Code → User: The `src/price.js` helper has reported back. ',
    'Claude Code → User: `src/price.js` exports a `total(items)` funct',
    'mission.completed',
    '# Thanks. Say bye in one word.',
    'User → Claude Code: Thanks. Say bye in one word.',
    'Claude Code → User: Bye!',
    'mission.completed',
  ],
};

describe.each(Object.keys(stories))('the session "%s"', (name) => {
  const events = translate(recording(name));

  it('reads like what happened', () => {
    const expected = stories[name]!;
    const told = story(events);
    expect(told.map((line, i) => line.slice(0, expected[i]?.length))).toEqual(expected);
  });

  it('ends each mission with its last event', () => {
    const last = new Map(events.map((event) => [event.missionId, event.eventType]));
    expect([...new Set(last.values())]).toEqual(['mission.completed']);
  });

  it('gives events that the server accepts', () => {
    expect(events.map(parseEvent).filter((result) => !result.ok)).toEqual([]);
  });

  it('puts no texts into fields that are always stored', () => {
    const private_ = translate(recording(name), { messageContent: false, toolOutputs: false });
    for (const event of private_) {
      const { goal, error, role } = event.payload ?? {};
      const stored = JSON.stringify([goal, error, role]);
      expect(stored).not.toMatch(/tests fail|subagent|helpers at|hello|sleep|No such file/i);
      if (goal) expect(goal).toBe('Work in tea-shop');
    }
  });
});
