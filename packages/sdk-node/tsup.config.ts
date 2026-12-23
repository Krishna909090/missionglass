import { cpSync } from 'node:fs';
import { defineConfig } from 'tsup';

// The protocol is bundled in, so the published package has no dependencies.
export default defineConfig({
  entry: ['src/index.ts', 'src/check.ts'],
  format: 'esm',
  target: 'node20',
  clean: true,
  dts: { entry: 'src/index.ts' },
  // pnpm adds LICENSE to the package by itself, but not NOTICE.
  onSuccess: async () => cpSync('../../NOTICE', 'dist/NOTICE'),
});
