import { defineConfig } from 'vitest/config';

const cfWorkersShimPath = decodeURIComponent(
  new URL('./test/helpers/cloudflare-workers-shim.ts', import.meta.url).pathname,
).replace(/^\/([A-Za-z]:)/, '$1');

export default defineConfig({
  resolve: {
    alias: {
      'cloudflare:workers': cfWorkersShimPath,
    },
  },
  test: {
    environment: 'node',
    globals: false,
    include: ['test/**/*.test.ts'],
  },
});
