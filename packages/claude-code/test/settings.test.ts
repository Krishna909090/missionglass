import { expect, it } from 'vitest';
import {
  claudeCodeSettings,
  isComplete,
  readConnection,
  withConnection,
  withoutConnection,
} from '../src/settings';

const mine = { endpoint: 'http://127.0.0.1:47318', key: 'mgk_first-key_0123456789' };
const next = { endpoint: 'http://127.0.0.1:47320', key: 'mgk_second-key_0123456789' };
const own = {
  permissions: { allow: ['Bash(npm test *)'] },
  hooks: {
    Stop: [{ hooks: [{ type: 'command', command: 'say done' }] }],
    Notification: [{ matcher: '', hooks: [{ type: 'command', command: 'say look' }] }],
  },
};
const written = JSON.stringify(own, null, 4) + '\n';

it('writes a file that is not there yet', () => {
  const text = withConnection('', mine);
  expect(text).toBe(claudeCodeSettings(mine.endpoint, mine.key) + '\n');
  expect(readConnection(text)).toEqual(mine);
});

it('leaves everything else in the file as it is', () => {
  const text = withConnection(written, mine);
  expect(readConnection(text)).toEqual(mine);
  const settings = JSON.parse(text) as typeof own;
  expect(settings.permissions).toEqual(own.permissions);
  expect(settings.hooks.Notification).toEqual(own.hooks.Notification);
  expect(settings.hooks.Stop).toHaveLength(2);
  expect(settings.hooks.Stop[0]).toEqual(own.hooks.Stop[0]);
  expect(withoutConnection(text)).toBe(written);
});

it('replaces an earlier connection', () => {
  const text = withConnection(withConnection(written, mine), next);
  expect(text).toBe(withConnection(written, next));
  expect(text).not.toContain(mine.key);
});

it('knows a file that an earlier version has written', () => {
  const text = withConnection(written, mine);
  expect(isComplete(text)).toBe(true);
  expect(isComplete(written)).toBe(false);
  const { hooks } = JSON.parse(text) as { hooks: Record<string, unknown> };
  delete hooks.MessageDisplay;
  const earlier = JSON.stringify({ hooks });
  expect(isComplete(earlier)).toBe(false);
  expect(isComplete(withConnection(earlier, readConnection(earlier)!))).toBe(true);
});

it('keeps a hook that a person added next to its own', () => {
  const settings = JSON.parse(withConnection('', mine)) as typeof own;
  settings.hooks.Stop[0]!.hooks.push({ type: 'command', command: 'say done' });
  const rest = withoutConnection(JSON.stringify(settings));
  expect(JSON.parse(rest)).toEqual({ hooks: { Stop: own.hooks.Stop } });
});

it('takes itself out completely', () => {
  expect(withoutConnection(withConnection('', mine))).toBe('{}\n');
});

it('keeps the line ends of Windows', () => {
  const text = withConnection(written.replaceAll('\n', '\r\n'), mine);
  expect(text.replaceAll('\r\n', '')).not.toContain('\n');
});

it.each(['{ "hooks": ', '[]', '{ "hooks": [] }', '// mine\n{}'])('does not touch %j', (text) => {
  expect(() => withConnection(text, mine)).toThrow('is not valid');
  expect(readConnection(text)).toBeNull();
});
