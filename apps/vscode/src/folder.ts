import { execFile } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { delimiter, dirname, join, sep } from 'node:path';
import { EXAMPLES } from './examples';

/** What the agents in a folder are written with. */
export type Kind = 'node' | 'python' | 'langgraph';

export interface Command {
  program: string;
  args: string[];
}
/** The command as a person would type it in the folder. */
export const show = ({ program, args }: Command, folder: string) =>
  [program, ...args]
    .map((part) => (part.startsWith(folder + sep) ? part.slice(folder.length + 1) : part))
    .map((part) => (/[\s<>]/.test(part) ? `"${part}"` : part))
    .join(' ');

const windows = process.platform === 'win32';
const PYTHON_PACKAGES: Record<'python' | 'langgraph', string[]> = {
  python: ['missionglass'],
  // The first version that records LangGraph.
  langgraph: ['missionglass>=0.2.0', 'langgraph'],
};
const MANIFESTS = ['pyproject.toml', 'requirements.txt', 'setup.py', 'Pipfile'];

const EXAMPLE_FILES = Object.values(EXAMPLES).map(({ file }) => file);

const read = (path: string) => {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return '';
  }
};

/** What the folder seems to use. Empty or with several entries when that is for a person to say. */
export function kindsIn(folder: string): Kind[] {
  const has = (name: string) => existsSync(join(folder, name));
  let names: string[] = [];
  try {
    names = readdirSync(folder);
  } catch {
    // The steps after this one say what is wrong with the folder.
  }
  const scripts = names.filter((name) => name.endsWith('.py') && !EXAMPLE_FILES.includes(name));
  const kinds: Kind[] = has('package.json') ? ['node'] : [];
  if (scripts.length || MANIFESTS.some(has)) {
    const listed = MANIFESTS.some((name) =>
      /\blang(graph|chain)\b/i.test(read(join(folder, name))),
    );
    // Enough to recognise a small project without a list of its packages.
    const imported = scripts
      .slice(0, 50)
      .some((name) => /^\s*(from|import)\s+lang(graph|chain)/m.test(read(join(folder, name))));
    kinds.push(listed || imported ? 'langgraph' : 'python');
  }
  return kinds;
}

// --- .env and .gitignore ---------------------------------------------------------------------------

const KEYS = ['MISSIONGLASS_ENDPOINT', 'MISSIONGLASS_PROJECT_ID', 'MISSIONGLASS_API_KEY'] as const;
export type Settings = Record<(typeof KEYS)[number], string>;
const SETTING = /^\s*(?:export\s+)?(MISSIONGLASS_[A-Z_]+)\s*=\s*(.*?)\s*$/;

export function readSettings(text: string): Partial<Settings> {
  const found: Partial<Settings> = {};
  for (const line of text.split(/\r?\n/)) {
    const [, key, value] = SETTING.exec(line) ?? [];
    if (KEYS.includes(key as keyof Settings))
      found[key as keyof Settings] = value!.replace(/^(['"])(.*)\1$/, '$2');
  }
  return found;
}

/** Puts the settings into the text of a .env file and leaves every other line as it is. */
export function withSettings(text: string, settings: Settings): string {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const missing = new Set<string>(KEYS);
  const lines = (text ? text.split(/\r?\n/) : []).flatMap((line) => {
    const key = SETTING.exec(line)?.[1] as keyof Settings | undefined;
    if (!key || !KEYS.includes(key)) return [line];
    // The last of several lines would win, so only one stays.
    return missing.delete(key) ? [`${key}=${settings[key]}`] : [];
  });
  while (lines.at(-1) === '') lines.pop();
  if (missing.size === KEYS.length)
    lines.push(...(lines.length ? [''] : []), '# Missionglass, only for this computer');
  for (const key of KEYS) if (missing.has(key)) lines.push(`${key}=${settings[key]}`);
  return lines.join(eol) + eol;
}

export function withIgnored(text: string, entries: string[]): string {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  return text + (text && !text.endsWith('\n') ? eol : '') + entries.join(eol) + eol;
}

const listed = (text: string, entry: string) =>
  text.split(/\r?\n/).some((line) => line.trim().replace(/^\/|\/$/g, '') === entry);

function above(folder: string, name: string): string | null {
  for (let at = folder; ; at = dirname(at)) {
    if (existsSync(join(at, name))) return at;
    if (at === dirname(at)) return null;
  }
}

const succeeds = ({ program, args }: Command, cwd: string) =>
  answer({ program, args }, cwd).then((a) => a !== null);

/** What a program prints, or null when it fails or does not exist. */
function answer({ program, args }: Command, cwd: string): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(program, args, { cwd, timeout: 20_000, windowsHide: true }, (error, stdout) =>
      resolve(error ? null : stdout.trim()),
    );
  });
}

/** Whether Git already keeps a copy of the file. Ignoring it then changes nothing. */
export async function isTracked(folder: string, name: string): Promise<boolean> {
  if (!above(folder, '.git')) return false;
  return succeeds({ program: 'git', args: ['ls-files', '--error-unmatch', '--', name] }, folder);
}

/** The entries that .gitignore still needs. */
export async function notIgnored(folder: string, names: string[]): Promise<string[]> {
  const text = read(join(folder, '.gitignore'));
  const inGit = above(folder, '.git') !== null;
  const needed: string[] = [];
  for (const name of names) {
    // Git knows best, because a rule can also stand in another file.
    const command = { program: 'git', args: ['check-ignore', '-q', '--', name] };
    if (listed(text, name) || (inGit && (await succeeds(command, folder)))) continue;
    needed.push(name);
  }
  return needed;
}

// --- Installing and running ------------------------------------------------------------------------

export interface Plan {
  kind: Kind;
  /** Commands to run in the folder, in this order. */
  install: Command[];
  /** Names that Git should ignore and does not yet. */
  ignore: string[];
  example: { file: string; exists: boolean; run: Command };
}
export class SetupError extends Error {}

/** @param chosenPython The environment that is chosen in the editor, if there is one. */
export async function planFor(folder: string, kind: Kind, chosenPython?: string): Promise<Plan> {
  const { file } = EXAMPLES[kind];
  const { install, run, creates } =
    kind === 'node' ? forNode(folder, file) : await forPython(folder, kind, file, chosenPython);
  return {
    kind,
    install,
    ignore: await notIgnored(folder, ['.env', ...creates]),
    example: { file, exists: existsSync(join(folder, file)), run },
  };
}

function forNode(folder: string, file: string) {
  const installed = existsSync(join(folder, 'node_modules', 'missionglass', 'package.json'));
  const locked = (...names: string[]) => names.some((name) => above(folder, name));
  const root = read(join(folder, 'package.json'));
  let command: Command;
  let run: Command = { program: 'node', args: [file] };
  if (locked('pnpm-lock.yaml', 'pnpm-workspace.yaml')) {
    // pnpm and Yarn 1 want to be told that the root of a workspace is really meant.
    const isRoot = existsSync(join(folder, 'pnpm-workspace.yaml'));
    command = { program: 'pnpm', args: ['add', ...(isRoot ? ['-w'] : []), 'missionglass'] };
  } else if (locked('yarn.lock')) {
    const isRoot =
      /"workspaces"/.test(root) && /yarn lockfile v1/.test(read(join(folder, 'yarn.lock')));
    command = { program: 'yarn', args: ['add', ...(isRoot ? ['-W'] : []), 'missionglass'] };
    run = { program: 'yarn', args: ['node', file] };
  } else if (locked('bun.lock', 'bun.lockb')) {
    command = { program: 'bun', args: ['add', 'missionglass'] };
  } else {
    command = { program: 'npm', args: ['install', 'missionglass'] };
  }
  return { install: installed ? [] : [command], run, creates: [] as string[] };
}

async function forPython(
  folder: string,
  kind: 'python' | 'langgraph',
  file: string,
  chosen?: string,
) {
  const packages = PYTHON_PACKAGES[kind];
  const creates: string[] = [];
  if (above(folder, 'uv.lock'))
    return {
      install: [{ program: 'uv', args: ['add', ...packages] }],
      run: { program: 'uv', args: ['run', 'python', file] },
      creates,
    };
  if (existsSync(join(folder, 'poetry.lock')))
    return {
      install: [{ program: 'poetry', args: ['add', ...packages] }],
      run: { program: 'poetry', args: ['run', 'python', file] },
      creates,
    };

  const inside = (name: string) =>
    join(folder, name, ...(windows ? ['Scripts', 'python.exe'] : ['bin', 'python']));
  const own = ['.venv', 'venv', 'env'].map(inside).find(existsSync);
  const python = own ?? chosen;
  if (python) {
    const old = await tooOld({ program: python, args: [] }, kind, folder);
    if (old) throw new SetupError(old);
    const run = { program: python, args: [file] };
    const wanted = kind === 'langgraph' ? 'missionglass.langgraph, langgraph' : 'missionglass';
    const ready = await succeeds({ program: python, args: ['-c', `import ${wanted}`] }, folder);
    if (ready) return { install: [], run, creates };
    // An environment made by uv has no pip of its own.
    const pip = await succeeds({ program: python, args: ['-m', 'pip', '--version'] }, folder);
    const install = pip
      ? { program: python, args: ['-m', 'pip', 'install', ...packages] }
      : { program: 'uv', args: ['pip', 'install', '--python', python, ...packages] };
    return { install: [install], run, creates };
  }

  // Many systems refuse to install packages outside an environment, and it keeps the folder tidy.
  const base = await systemPython(kind, folder);
  const made = inside('.venv');
  return {
    install: [
      { program: base.program, args: [...base.args, '-m', 'venv', '.venv'] },
      { program: made, args: ['-m', 'pip', 'install', ...packages] },
    ],
    run: { program: made, args: [file] },
    creates: ['.venv'],
  };
}

const needs = (kind: Kind) => (kind === 'langgraph' ? 11 : 10);

/** What to tell someone whose Python is too old, or null when it is fine. */
async function tooOld(python: Command, kind: Kind, cwd: string): Promise<string | null> {
  const code = 'import sys; print("%d.%d" % sys.version_info[:2])';
  const version = await answer({ ...python, args: [...python.args, '-c', code] }, cwd);
  if (!version) return `${python.program} does not start.`;
  const [major, minor] = version.split('.').map(Number);
  if (major === 3 && minor! >= needs(kind)) return null;
  return `This folder uses Python ${version}, and ${kind === 'langgraph' ? 'LangGraph' : 'the package'} needs 3.${needs(kind)} or later.`;
}

async function systemPython(kind: Kind, cwd: string): Promise<Command> {
  const names = ['python3', 'python', ...[14, 13, 12, 11, 10].map((minor) => `python3.${minor}`)];
  const candidates: Command[] = names
    .map(onPath)
    // Without Apple's developer tools this one only opens a window that offers them. It is too old
    // in any case.
    .filter((path) => path !== null && path !== '/usr/bin/python3')
    .map((program) => ({ program: program!, args: [] }));
  if (windows && onPath('py')) candidates.unshift({ program: 'py', args: ['-3'] });
  for (const candidate of candidates)
    if ((await tooOld(candidate, kind, cwd)) === null) return candidate;
  throw new SetupError(
    `No Python 3.${needs(kind)} or later was found. Install it from python.org and try again.`,
  );
}

function onPath(name: string): string | null {
  const names = windows ? [`${name}.exe`] : [name];
  for (const folder of (process.env.PATH ?? '').split(delimiter).filter(Boolean))
    for (const file of names) {
      const path = join(folder, file);
      if (statSync(path, { throwIfNoEntry: false })?.isFile()) return path;
    }
  return null;
}
