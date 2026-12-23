import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@agentradar/sdk': fileURLToPath(
        new URL('./packages/sdk-node/src/index.ts', import.meta.url),
      ),
    },
  },
  test: { include: ['{packages,apps,examples}/**/test/*.test.ts'], testTimeout: 15_000 },
});
