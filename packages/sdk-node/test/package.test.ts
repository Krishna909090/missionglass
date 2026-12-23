import { existsSync, readFileSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const dist = fileURLToPath(new URL('../dist/', import.meta.url));

// Runs only after `pnpm build`. CI builds first, so it always runs there.
it.skipIf(!existsSync(dist))('the built package only refers to itself and to Node.js', () => {
  for (const file of ['index.d.ts', 'index.js', 'check.js']) {
    const text = readFileSync(dist + file, 'utf8');
    const imports = [...text.matchAll(/(?:from|import)\s*["']([^"']+)["']/g)].map((m) => m[1]!);
    const foreign = imports.filter(
      (name) => !name.startsWith('./') && !builtinModules.includes(name.replace('node:', '')),
    );
    expect(foreign, file).toEqual([]);
  }
});
