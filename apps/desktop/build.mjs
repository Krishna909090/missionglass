// Builds the three Electron entry points and the UI. With --dev, it also watches and starts the app.
import { spawn } from 'node:child_process';
import { rmSync } from 'node:fs';
import { resolve } from 'node:path';
import electron from 'electron';
import * as esbuild from 'esbuild';
import { build as buildUi, createServer } from 'vite';
import { writeNotices } from './notices.mjs';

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
