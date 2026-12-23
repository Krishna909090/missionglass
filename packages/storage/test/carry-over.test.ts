import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '@missionglass/shared';
import { carryOver, SqliteRepository } from '../src/index';

let dir: string;
let from: string;
let to: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'missionglass-'));
  from = join(dir, 'old', 'data', 'old.db');
  to = join(dir, 'new', 'data', 'new.db');
});
afterEach(() => rmSync(dir, { recursive: true }));
const project = (repo: SqliteRepository, id: string) =>
  repo.createProject({
    id,
    name: id,
    description: '',
    isDemo: false,
    key: { hash: `h-${id}`, prefix: 'ark_' },
    settings: DEFAULT_SETTINGS,
  });

it('takes over everything once, even while the old app is open', () => {
  const old = new SqliteRepository(from);
  project(old, 'mine');
  expect(carryOver(from, to)).toBe(true);
  if (process.platform !== 'win32') expect(statSync(to).mode & 0o777).toBe(0o600);

  const repo = new SqliteRepository(to);
  expect(repo.findProjectByKeyHash('h-mine')).toMatchObject({ id: 'mine' });
  // Later changes in the old app do not replace what is in the new one.
  project(old, 'later');
  expect(carryOver(from, to)).toBe(false);
  expect(repo.listProjects()).toHaveLength(1);
  expect(old.listProjects()).toHaveLength(2);
  repo.close();
  old.close();
});

it('does nothing when there is no old data', () => {
  expect(carryOver(from, to)).toBe(false);
  expect(existsSync(to)).toBe(false);
});

it('leaves no half-made copy when the old file cannot be read', () => {
  mkdirSync(join(dir, 'old', 'data'), { recursive: true });
  writeFileSync(from, 'this is not a database, and it is long enough to be read as one'.repeat(20));
  expect(() => carryOver(from, to)).toThrow();
  expect(existsSync(to)).toBe(false);
});
