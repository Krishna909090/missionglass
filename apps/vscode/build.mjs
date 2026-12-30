// Builds the extension, its server process and the page into dist.
import { copyFileSync, mkdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import * as esbuild from 'esbuild';
import { build as buildUi } from 'vite';
import { writeNotices } from '../desktop/notices.mjs';

process.chdir(import.meta.dirname);
rmSync('dist', { recursive: true, force: true });
// vsce does not create the folder it writes to.
mkdirSync('dist-pack', { recursive: true });

/** @type {Set<string>} */
const sources = new Set();
const collect = {
  name: 'collect-sources',
  /** @param {{ id: string }} module */
  moduleParsed: (module) => void sources.add(module.id.replace(/^\0|\?.*$/g, '')),
};

const [node] = await Promise.all([
  esbuild.build({
    entryPoints: ['src/extension.ts', 'src/backend.ts'],
    outdir: 'dist',
    outExtension: { '.js': '.cjs' },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    // What VS Code 1.105 runs on, the oldest version in package.json.
    target: 'node22',
    external: ['vscode'],
    // A server from an older build is replaced by one from a newer build.
    define: { BUILD: String(Date.now()) },
    minify: true,
    legalComments: 'none',
    metafile: true,
    logLevel: 'warning',
  }),
  buildUi({
    configFile: false,
    root: 'webview',
    // The page has another address in every editor, so parts that load later are found next to it.
    base: './',
    logLevel: 'error',
    plugins: [react(), collect],
    build: {
      outDir: '../dist/webview',
      target: 'chrome138',
      chunkSizeWarningLimit: 800,
      cssCodeSplit: false,
      rolldownOptions: {
        input: 'webview/main.ts',
        output: { entryFileNames: 'main.js', assetFileNames: 'main[extname]' },
      },
    },
  }),
]);
for (const input of Object.keys(node.metafile.inputs)) sources.add(resolve(input));
writeNotices(sources);
copyFileSync('../../LICENSE', 'dist/LICENSE.txt');
copyFileSync('../../NOTICE', 'dist/NOTICE.txt');
