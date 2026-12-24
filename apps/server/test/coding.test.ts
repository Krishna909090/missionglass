import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { claudeCodeSettings } from '@missionglass/claude-code/settings';
import type { StoredEvent } from '@missionglass/event-protocol';
import type { MissionSummary } from '@missionglass/shared';
import { harness } from './helpers';

const recording = (name: string) =>
  readFileSync(
    new URL(`../../../packages/claude-code/test/recordings/${name}.jsonl`, import.meta.url),
    'utf8',
  )
    .trim()
    .split('\n');
const steps = recording('fix-a-bug');

type Harness = Awaited<ReturnType<typeof harness>>;
let app: Harness;
afterEach(() => app.server.close());

const post = (key: string, body: string) =>
  fetch(`${app.server.endpoint}/v1/claude-code`, {
    method: 'POST',
    headers: { 'x-missionglass-key': key, 'Content-Type': 'application/json' },
    body,
  });
const missions = (id: string) => app.get<MissionSummary[]>(`/api/projects/${id}/missions`);
const events = (id: string) => app.get<StoredEvent[]>(`/api/projects/${id}/events`);
const capture = (all: boolean) => ({
  capture: { messageContent: all, toolInputs: all, toolOutputs: all },
});

describe('POST /v1/claude-code', () => {
  it('shows a task while it goes on, and never answers anything', async () => {
    app = await harness();
    const { id, key } = await app.project(capture(true));
    const [stop, end] = steps.slice(-2);
    for (const step of steps.slice(0, -2)) {
      const response = await post(key, step);
      expect([response.status, await response.text()]).toEqual([204, '']);
    }
    expect(await missions(id)).toMatchObject([{ status: 'running', agentCount: 1 }]);
    await post(key, stop!);
    await post(key, end!);
    const [mission, ...others] = await missions(id);
    expect(others).toEqual([]);
    expect(mission).toMatchObject({ status: 'completed', openAlertCount: 0 });
    expect(mission!.goal).toMatch(/^The tests fail\./);
    const outputs = (await events(id)).map((event) => event.payload?.toolOutput).join();
    expect(outputs).toContain('+  return sum >= 2000');
  });

  it('shows what Claude Code notes after a failed test, and does not take it for an answer', async () => {
    app = await harness();
    const { id, key } = await app.project(capture(true));
    for (const step of recording('notes-in-the-editor')) await post(key, step);
    const [last, first] = await missions(id);
    expect([last, first]).toMatchObject([{ openAlertCount: 0 }, { openAlertCount: 0 }]);
    const notes = (await events(id)).filter(
      (event) => event.eventType === 'agent.status.changed' && event.payload?.message,
    );
    expect(notes).toHaveLength(4);
    expect(notes[1]!.payload!.message).toContain('expects 1800 but gets 1600');
  });

  it.skipIf(process.platform === 'win32')(
    'gets notes from the command, which does not wait for a server that hangs',
    async () => {
      app = await harness();
      const { id, key } = await app.project(capture(true));
      const run = (endpoint: string, body: string) =>
        new Promise<string>((resolve) => {
          const all = JSON.parse(claudeCodeSettings(endpoint, key)) as {
            hooks: Record<string, [{ hooks: [{ command: string }] }]>;
          };
          const shell = spawn('/bin/sh', ['-c', all.hooks.MessageDisplay![0].hooks[0].command]);
          let printed = '';
          shell.stdout.on('data', (data) => (printed += data));
          shell.on('close', (code) => resolve(`${code}${printed}`));
          shell.stdin.end(body);
        });
      const [ask, note, use] = recording('notes-in-the-editor');
      await post(key, ask!);
      const special = JSON.stringify({ ...JSON.parse(note!), delta: "It's 100% `$HOME` \\n" });
      expect(await run(app.server.endpoint, special)).toBe('0');
      await new Promise((resolve) => setTimeout(resolve, 300));
      await post(key, use!);
      const texts = (await events(id)).map((event) => event.payload?.message);
      expect(texts).toContain("It's 100% `$HOME` \\n");

      const hangs = createServer(() => {}).listen(0, '127.0.0.1');
      await new Promise((resolve) => hangs.once('listening', resolve));
      const start = Date.now();
      await run(`http://127.0.0.1:${(hangs.address() as AddressInfo).port}`, note!);
      expect(Date.now() - start).toBeLessThan(1000);
      hangs.unref();
    },
  );

  it('stores no texts unless the project keeps them', async () => {
    app = await harness();
    const { id, key } = await app.project(capture(false));
    for (const step of steps) await post(key, step);
    const stored = JSON.stringify([await events(id), await missions(id)]);
    expect(stored).toContain('Work in tea-shop');
    expect(stored).not.toMatch(/tests fail|price\.js|node --test|reduce/);
  });

  it('needs a key, and takes a file of some megabytes', async () => {
    app = await harness();
    const { id, key } = await app.project(capture(true));
    expect((await post('mgk_wrong_key_wrong_key_wrong', steps[1]!)).status).toBe(401);
    expect((await post(key, '{')).status).toBe(400);
    const large = { ...JSON.parse(steps[2]!), tool_input: { content: 'x'.repeat(5_000_000) } };
    expect((await post(key, JSON.stringify(large))).status).toBe(204);
    expect((await events(id)).some((event) => event.eventType === 'agent.tool.called')).toBe(true);
  });

  it('goes on with a task after a deletion as with a new one', async () => {
    app = await harness();
    const { id, key } = await app.project(capture(true));
    await post(key, steps[1]!);
    const [mission] = await missions(id);
    await app.request('DELETE', `/api/projects/${id}/missions/${mission!.id}`);
    expect(await missions(id)).toEqual([]);
    await post(key, steps[2]!);
    expect(await missions(id)).toMatchObject([{ goal: 'Work in tea-shop', status: 'running' }]);
  });
});
