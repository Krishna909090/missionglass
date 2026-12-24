import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import * as esbuild from 'esbuild';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import type { StoredEvent } from '@missionglass/event-protocol/core';
import type { MissionSummary, Project } from '@missionglass/shared';
import { SETTINGS_FILE } from '@missionglass/claude-code/settings';
import {
  claudeLastWorked,
  claudeObstacle,
  claudeProject,
  connectClaudeCode,
  disconnectClaudeCode,
  readyClaudeProject,
  refreshConnection,
} from '../src/claude-code';
import { EXAMPLES } from '../src/examples';
import {
  kindsIn,
  planFor,
  readSettings,
  show,
  withIgnored,
  withSettings,
  type Kind,
  type Plan,
} from '../src/folder';
import { ServerLink } from '../src/link';
import { connectedProject, obstacle, setUp, type Host } from '../src/steps';

const windows = process.platform === 'win32';
const wait = { timeout: 10_000, interval: 20 };
let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'missionglass setup '));
});
afterEach(() => rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

const put = (name: string, text = '') => {
  const path = join(folder, name);
  mkdirSync(resolve(path, '..'), { recursive: true });
  writeFileSync(path, text);
  return path;
};
const text = (name: string) => readFileSync(join(folder, name), 'utf8');
const git = (...args: string[]) => execFileSync('git', args, { cwd: folder, stdio: 'pipe' });

test('it recognises what a folder is written with', () => {
  expect(kindsIn(folder)).toEqual([]);
  put('missionglass_example.py', 'import langgraph');
  expect(kindsIn(folder)).toEqual([]);
  put('main.py', 'print("from langgraph")');
  expect(kindsIn(folder)).toEqual(['python']);
  put('team.py', 'from langgraph.graph import StateGraph');
  expect(kindsIn(folder)).toEqual(['langgraph']);
  put('package.json', '{}');
  expect(kindsIn(folder)).toEqual(['node', 'langgraph']);
});

test('a list of packages is enough to recognise LangChain', () => {
  put('pyproject.toml', '[project]\ndependencies = ["langchain-openai>=1"]');
  expect(kindsIn(folder)).toEqual(['langgraph']);
});

const settings = {
  MISSIONGLASS_ENDPOINT: 'http://127.0.0.1:47318',
  MISSIONGLASS_PROJECT_ID: 'shop-1',
  MISSIONGLASS_API_KEY: 'mg_new',
};
const block = Object.entries(settings).map(([key, value]) => `${key}=${value}`);

test('it adds its settings to .env and leaves the rest as it is', () => {
  const comment = '# Missionglass, only for this computer';
  expect(withSettings('', settings)).toBe([comment, ...block, ''].join('\n'));
  expect(withSettings('OPENAI_API_KEY=a\r\n\r\n', settings)).toBe(
    ['OPENAI_API_KEY=a', '', comment, ...block, ''].join('\r\n'),
  );
  const old =
    'A=1\nexport MISSIONGLASS_API_KEY="mg_old"\nMISSIONGLASS_API_KEY=mg_older\nMISSIONGLASS_DEBUG=1\nB=2';
  expect(withSettings(old, settings)).toBe(
    ['A=1', block[2], 'MISSIONGLASS_DEBUG=1', 'B=2', block[0], block[1], ''].join('\n'),
  );
  expect(withSettings(withSettings(old, settings), settings)).toBe(withSettings(old, settings));
  expect(readSettings(withSettings(old, settings))).toEqual(settings);
  expect(readSettings("MISSIONGLASS_API_KEY='mg_a'")).toEqual({ MISSIONGLASS_API_KEY: 'mg_a' });
});

test('it adds to .gitignore on a line of its own', () => {
  expect(withIgnored('', ['.env'])).toBe('.env\n');
  expect(withIgnored('dist', ['.env', '.venv'])).toBe('dist\n.env\n.venv\n');
  expect(withIgnored('dist\r\n', ['.env'])).toBe('dist\r\n.env\r\n');
});

test('it asks Git what is ignored, and refuses when Git already keeps .env', async () => {
  put('package.json', '{}');
  expect((await planFor(folder, 'node')).ignore).toEqual(['.env']);
  put('.gitignore', 'node_modules\n/.env\n');
  expect((await planFor(folder, 'node')).ignore).toEqual([]);
  git('init', '-q');
  put('.gitignore', '*.env\n.env*\n');
  expect((await planFor(folder, 'node')).ignore).toEqual([]);
  expect(await obstacle(folder)).toBeNull();
  put('.env', 'SECRET=1');
  git('add', '-f', '.env');
  expect(await obstacle(folder)).toContain('Git keeps a copy of .env');
});

test('it uses the package manager of the folder, and installs nothing twice', async () => {
  const command = async () => {
    const [install] = (await planFor(folder, 'node')).install;
    return install && [install.program, ...install.args].join(' ');
  };
  put('package.json', '{}');
  expect(await command()).toBe('npm install missionglass');
  put('bun.lock');
  expect(await command()).toBe('bun add missionglass');
  put('yarn.lock', '# yarn lockfile v1');
  expect(await command()).toBe('yarn add missionglass');
  put('package.json', '{ "workspaces": ["a"] }');
  expect(await command()).toBe('yarn add -W missionglass');
  put('pnpm-lock.yaml');
  expect(await command()).toBe('pnpm add missionglass');
  put('pnpm-workspace.yaml');
  expect(await command()).toBe('pnpm add -w missionglass');
  put('node_modules/missionglass/package.json', '{}');
  expect(await command()).toBeUndefined();
});

/** A stand-in for Python that says which version it is and knows the given modules. */
const fakePython = (path: string, version: string, works: string) => {
  put(
    path,
    `#!/bin/sh\ncase "$*" in\n  *version_info*) echo ${version} ;;\n  ${works}) ;;\n  *) exit 1 ;;\nesac\n`,
  );
  chmodSync(join(folder, path), 0o755);
  return join(folder, path);
};

describe.skipIf(windows)('Python', () => {
  test('it uses the environment in the folder, or else the chosen one', async () => {
    const chosen = fakePython('elsewhere/python', '3.12', '"-m pip --version"');
    expect((await planFor(folder, 'python', chosen)).install).toEqual([
      { program: chosen, args: ['-m', 'pip', 'install', 'missionglass'] },
    ]);
    const own = fakePython('.venv/bin/python', '3.12', '"-m pip --version"');
    const plan = await planFor(folder, 'langgraph', chosen);
    expect(plan.install).toEqual([
      { program: own, args: ['-m', 'pip', 'install', 'missionglass>=0.2.0', 'langgraph'] },
    ]);
    expect(show(plan.install[0]!, folder)).toBe(
      '.venv/bin/python -m pip install "missionglass>=0.2.0" langgraph',
    );
    expect(plan.ignore).toEqual(['.env']);
  });

  test('it installs with uv where there is no pip, and nothing where nothing is missing', async () => {
    const own = fakePython('.venv/bin/python', '3.12', 'nothing');
    expect((await planFor(folder, 'python')).install[0]!.args.slice(0, 4)).toEqual([
      'pip',
      'install',
      '--python',
      own,
    ]);
    fakePython('.venv/bin/python', '3.12', '"-c import missionglass"');
    expect((await planFor(folder, 'python')).install).toEqual([]);
  });

  test('it says so when Python is too old', async () => {
    fakePython('.venv/bin/python', '3.10', '*');
    await expect(planFor(folder, 'langgraph')).rejects.toThrow('needs 3.11 or later');
    expect((await planFor(folder, 'python')).install).toEqual([]);
  });
});

test('it only sees when Claude Code worked in a folder', async () => {
  const home = join(folder, 'claude');
  vi.stubEnv('CLAUDE_CONFIG_DIR', home);
  try {
    expect(await claudeLastWorked(folder)).toBe(0);
    const name = realpathSync(folder).replace(/[^A-Za-z0-9]/g, '-');
    const session = put(`claude/projects/${name}/one.jsonl`);
    put(`claude/projects/${name}/memory.md`);
    utimesSync(session, 1000, 2000);
    expect(await claudeLastWorked(folder)).toBe(2_000_000);
  } finally {
    vi.unstubAllEnvs();
  }
});

test('it says why Claude Code cannot be connected', async () => {
  expect(await claudeObstacle(folder)).toBeNull();
  put(SETTINGS_FILE, '{ "hooks": ');
  expect(await claudeObstacle(folder)).toContain('is not valid');
  put(SETTINGS_FILE, '{}');
  git('init', '-q');
  expect(await claudeObstacle(folder)).toBeNull();
  git('add', '-f', SETTINGS_FILE);
  expect(await claudeObstacle(folder)).toContain('end up in your commits');
});

describe('with a local server', () => {
  let built: string;
  let link: ServerLink;
  let host: Host;
  let output = '';

  beforeAll(async () => {
    built = mkdtempSync(join(tmpdir(), 'missionglass-setup-server-'));
    await Promise.all([
      esbuild.build({
        entryPoints: [join(import.meta.dirname, '../src/backend.ts')],
        outfile: join(built, 'backend.cjs'),
        bundle: true,
        platform: 'node',
        format: 'cjs',
      }),
      esbuild.build({
        entryPoints: [resolve('packages/sdk-node/src/index.ts')],
        outfile: join(built, 'missionglass', 'index.js'),
        bundle: true,
        platform: 'node',
        format: 'esm',
      }),
    ]);
    writeFileSync(
      join(built, 'missionglass', 'package.json'),
      '{ "name": "missionglass", "type": "module", "main": "index.js" }',
    );
    link = new ServerLink({
      backend: join(built, 'backend.cjs'),
      logFile: null,
      dataFolder: join(built, 'data'),
      formerDatabasePath: null,
      port: 0,
      version: 'test',
      build: 1,
      idleMs: 200,
      demoSpeed: 1,
    });
    mkdirSync(join(built, 'data'));
    link.start();
    const endpoint = await vi.waitFor(() => {
      if (link.state.phase !== 'ready') throw new Error(link.state.phase);
      return link.state.endpoint;
    }, wait);
    host = {
      endpoint,
      request: (...call) => link.request(...call),
      say: () => undefined,
      log: (part) => (output += part),
      signal: new AbortController().signal,
    };
  });
  afterAll(async () => {
    link.dispose();
    // The server ends a moment after its last window.
    await vi.waitFor(async () => {
      const answers = await fetch(`${host.endpoint}/health`).then(Boolean, () => false);
      if (answers) throw new Error('still running');
    }, wait);
    rmSync(built, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  const get = async <T>(path: string) => (await (await link.request('GET', path)).json()) as T;
  const eventsOf = ({ projectId, missionId }: { projectId: string; missionId: string }) =>
    get<StoredEvent[]>(`/api/projects/${projectId}/events?missionId=${missionId}&limit=1000`);
  const linkSdk = () =>
    cpSync(join(built, 'missionglass'), join(folder, 'node_modules/missionglass'), {
      recursive: true,
    });

  test('Claude Code: the folder finds its project again, also at a new address', async () => {
    expect(await claudeProject(folder, host)).toBeNull();
    const { project, key } = await readyClaudeProject(
      { name: 'Shop', keepText: true, earlier: null },
      host,
    );
    const { settings } = (await get<Project[]>('/api/projects')).find((p) => p.id === project.id)!;
    expect(settings.capture).toMatchObject({ toolInputs: true, toolOutputs: true });
    expect(settings.monitor.stallSeconds).toBe(900);

    const { endpoint } = host;
    await connectClaudeCode(folder, { endpoint, key });
    expect((await claudeProject(folder, host))!.project.id).toBe(project.id);
    if (!windows) expect(statSync(join(folder, SETTINGS_FILE)).mode & 0o777).toBe(0o600);
    const before = text(SETTINGS_FILE);
    expect(await refreshConnection(folder, host)).toBe(false);

    // An earlier version has added fewer commands.
    const { hooks } = JSON.parse(before) as { hooks: Record<string, unknown> };
    delete hooks.MessageDisplay;
    put(SETTINGS_FILE, JSON.stringify({ permissions: { allow: ['Read'] }, hooks }));
    expect(await refreshConnection(folder, host)).toBe(true);
    expect(JSON.parse(text(SETTINGS_FILE))).toEqual({
      permissions: { allow: ['Read'] },
      ...(JSON.parse(before) as object),
    });
    expect(await refreshConnection(folder, host)).toBe(false);
    put(SETTINGS_FILE, before);

    // Nobody listens at the old address any more.
    await connectClaudeCode(folder, { endpoint: 'http://127.0.0.1:1', key });
    expect(await refreshConnection(folder, host)).toBe(true);
    expect(text(SETTINGS_FILE)).toContain(`${endpoint}/v1/claude-code`);
    expect(JSON.parse(text(SETTINGS_FILE))).toEqual(JSON.parse(before));

    // Someone still does, for example the desktop app. Then it stays.
    const other = { ...host, endpoint: 'http://127.0.0.1:2' };
    expect(await refreshConnection(folder, other)).toBe(false);

    await disconnectClaudeCode(folder);
    expect(await claudeProject(folder, host)).toBeNull();
    expect(text('.gitignore')).toBe(`${SETTINGS_FILE}\n`);
  });

  test('Claude Code: names and times only', async () => {
    const none = { messageContent: false, toolInputs: false, toolOutputs: false };
    const now = async (id: string) =>
      (await get<Project[]>('/api/projects')).filter((project) => project.id === id);
    const connect = (keepText: boolean, earlier: Project | null) =>
      readyClaudeProject({ name: 'Shop', keepText, earlier }, host);
    const { project, key } = await connect(true, null);

    // The same project again, with a new key and what was chosen now.
    const again = await connect(false, project);
    expect(again.project.id).toBe(project.id);
    expect(again.key).not.toBe(key);
    const [only, ...others] = await now(project.id);
    expect(others).toEqual([]);
    expect(only!.settings.capture).toMatchObject(none);
    expect(again.key.startsWith(only!.keyPrefix!)).toBe(true);
  });

  test('Node.js: the example becomes the first mission', async () => {
    put('package.json', '{}');
    put('.env', 'OPENAI_API_KEY=mine\n');
    linkSdk();
    const plan = await planFor(folder, 'node');
    expect(plan.install).toEqual([]);
    expect(await connectedProject(folder, host)).toBeNull();
    const made = await setUp(folder, plan, { name: 'Shop', keepText: true }, host);

    const [mission] = await get<MissionSummary[]>(`/api/projects/${made.projectId}/missions`);
    expect(mission).toMatchObject({
      id: made.missionId,
      status: 'completed',
      goal: 'Summarise the weekly report',
      agentCount: 2,
      openAlertCount: 0,
    });
    expect(JSON.stringify(await eventsOf(made))).toContain('Done, in 6 words.');
    expect(text('.gitignore')).toBe('.env\n');
    expect(text('.env')).toContain('OPENAI_API_KEY=mine\n');
  });

  test('a folder that is already connected keeps its project, key and example', async () => {
    put('package.json', '{}');
    linkSdk();
    const first = await setUp(
      folder,
      await planFor(folder, 'node'),
      { name: 'Shop', keepText: false },
      host,
    );
    if (!windows) expect(statSync(join(folder, '.env')).mode & 0o777).toBe(0o600);
    expect(JSON.stringify(await eventsOf(first))).not.toContain('Done, in');
    const { file } = EXAMPLES.node;
    writeFileSync(join(folder, file), text(file).replace('weekly', 'monthly'));
    const before = text('.env');
    const connected = await connectedProject(folder, host);
    expect(connected?.project.id).toBe(first.projectId);

    const plan = await planFor(folder, 'node');
    expect(plan).toMatchObject({ ignore: [], example: { exists: true } });
    const second = await setUp(folder, plan, connected!, host);
    expect(second.projectId).toBe(first.projectId);
    expect(second.missionId).not.toBe(first.missionId);
    expect(text('.env')).toBe(before);
    expect(text(file)).toContain('monthly');

    writeFileSync(join(folder, '.env'), before.replace(/API_KEY=.*/, 'API_KEY=mg_wrong'));
    expect(await connectedProject(folder, host)).toBeNull();
  });

  const steps = (program: string, args: string[]): Plan => ({
    kind: 'node',
    install: [{ program, args }],
    ignore: ['.env'],
    example: { file: 'x.mjs', exists: true, run: { program: 'node', args: ['x.mjs'] } },
  });
  const projects = async () => (await get<Project[]>('/api/projects')).length;

  test('a failed installation leaves nothing behind and says why', async () => {
    const count = await projects();
    const failing = steps('node', ['-e', 'console.error("npm error code E404"); process.exit(1)']);
    const choice = { name: 'Shop', keepText: true };
    await expect(setUp(folder, failing, choice, host)).rejects.toThrow('npm error code E404');
    await expect(setUp(folder, steps('no-such-program', []), choice, host)).rejects.toThrow(
      '“no-such-program” was not found',
    );
    expect(existsSync(join(folder, '.env'))).toBe(false);
    expect(existsSync(join(folder, '.gitignore'))).toBe(false);
    expect(await projects()).toBe(count);
    expect(output).toContain('E404');
  });

  test('cancelling ends the command at once', async () => {
    const stop = new AbortController();
    const waiting = steps('node', ['-e', 'console.log("on"); setTimeout(() => {}, 60000)']);
    const started = Date.now();
    const run = setUp(
      folder,
      waiting,
      { name: 'Shop', keepText: true },
      { ...host, signal: stop.signal, log: (part) => part.includes('on\n') && stop.abort() },
    );
    await expect(run).rejects.toMatchObject({ name: 'AbortError' });
    expect(Date.now() - started).toBeLessThan(5000);
    expect(existsSync(join(folder, '.env'))).toBe(false);
  });

  test('it says so when the example runs but nothing arrives', async () => {
    put('x.mjs', '');
    const plan = { ...steps('node', ['-e', '0']) };
    await expect(setUp(folder, plan, { name: 'Shop', keepText: true }, host)).rejects.toThrow(
      'x.mjs ran, but no mission arrived.',
    );
  });

  /** Set MISSIONGLASS_TEST_PYTHON to an environment with LangGraph to test that example as well. */
  const python = process.env.MISSIONGLASS_TEST_PYTHON ?? (windows ? 'python' : 'python3');
  const can = (imports: string) => {
    const code = `import sys, ${imports}; assert sys.version_info >= (3, 10)`;
    try {
      execFileSync(python, ['-c', code], { stdio: 'ignore' });
      return true;
    } catch {
      return false;
    }
  };
  test.for<[Kind, string]>([
    ['python', 'json'],
    ['langgraph', 'langgraph, langchain_core'],
  ])('%s: the example becomes the first mission', async ([kind, imports], { skip }) => {
    skip(!can(imports), `${python} cannot run it`);
    cpSync(resolve('packages/sdk-python/src/missionglass'), join(folder, 'missionglass'), {
      recursive: true,
    });
    const { file } = EXAMPLES[kind];
    const plan: Plan = {
      kind,
      install: [],
      ignore: [],
      example: { file, exists: false, run: { program: python, args: [file] } },
    };
    const made = await setUp(folder, plan, { name: 'Reports', keepText: true }, host);
    const [mission] = await get<MissionSummary[]>(`/api/projects/${made.projectId}/missions`);
    expect(mission).toMatchObject({ status: 'completed', agentCount: 2, openAlertCount: 0 });
    const events = JSON.stringify(await eventsOf(made));
    expect(events).toContain('Sales grew by 12% in May.');
    expect(events).toContain('Done, in 6 words.');
  });
});
