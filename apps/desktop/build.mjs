// Builds the three Electron entry points and the UI. With --dev, it also watches and starts the app.
import { spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import electron from 'electron';
import * as esbuild from 'esbuild';
import { build as buildUi, createServer } from 'vite';

const dev = process.argv.includes('--dev');
process.chdir(import.meta.dirname);
rmSync('dist', { recursive: true, force: true });

/** @type {esbuild.BuildOptions} */
const options = {
  entryPoints: ['main', 'preload', 'backend'].map((name) => `electron/${name}.ts`),
  outdir: 'dist',
  outExtension: { '.js': '.cjs' },
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node24',
  external: ['electron'],
  minify: !dev,
  legalComments: 'none',
  metafile: true,
  logLevel: 'warning',
};

if (dev) {
  const context = await esbuild.context(options);
  await context.rebuild();
  await context.watch();
  const ui = await createServer();
  await ui.listen();
  const app = spawn(electron, ['.', ...process.argv.slice(2).filter((arg) => arg !== '--dev')], {
    stdio: 'inherit',
    env: { ...process.env, MISSIONGLASS_DEV_URL: 'http://127.0.0.1:5173/' },
  });
  app.on('exit', async (code) => {
    await Promise.all([context.dispose(), ui.close()]);
    process.exit(code ?? 0);
  });
} else {
  /** @type {Set<string>} */
  const sources = new Set();
  const collect = {
    name: 'collect-sources',
    /** @param {{ id: string }} module */
    moduleParsed: (module) => void sources.add(module.id.replace(/^\0|\?.*$/g, '')),
  };
  const [node] = await Promise.all([
    esbuild.build(options),
    buildUi({ logLevel: 'error', plugins: [collect], build: { chunkSizeWarningLimit: 800 } }),
  ]);
  for (const input of Object.keys(node.metafile.inputs)) sources.add(resolve(input));
  writeNotices(sources);
}

/**
 * The bundled libraries' licences require their text to travel with the app. This works from the
 * files that really went into the bundles, and stops the build if a library has no licence.
 * @param {Set<string>} files
 */
function writeNotices(files) {
  /** @type {Map<string, string>} */
  const notices = new Map();
  for (const file of files) {
    if (!file.includes('/node_modules/') && !file.includes('\\node_modules\\')) continue;
    let folder = dirname(file);
    let info;
    for (;;) {
      const manifest = join(folder, 'package.json');
      if (existsSync(manifest)) {
        info = JSON.parse(readFileSync(manifest, 'utf8'));
        if (info.name && info.version) break;
      }
      if (dirname(folder) === folder) throw new Error(`No package found for ${file}`);
      folder = dirname(folder);
    }
    const id = `${info.name} ${info.version}`;
    if (notices.has(id)) continue;
    if (!info.license) throw new Error(`${id} does not state a licence`);
    const name = readdirSync(folder).find((entry) => /^licen[cs]e/i.test(entry));
    const text = name
      ? readFileSync(join(folder, name), 'utf8').trim()
      : '(no licence file shipped)';
    notices.set(id, `${id}\nLicence: ${info.license}\n\n${text}\n`);
  }
  const sorted = [...notices].sort(([a], [b]) => a.localeCompare(b)).map(([, text]) => text);
  writeFileSync('dist/THIRD_PARTY_LICENSES.txt', sorted.join(`\n${'-'.repeat(80)}\n\n`));
}
