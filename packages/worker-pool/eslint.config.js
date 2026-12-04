import { defineConfig } from 'eslint/config';
import { baseConfig } from '@sheavly/eslint-config';

export default defineConfig([
  ...baseConfig({ tsconfigRootDir: import.meta.dirname }),
  // The one place a worker thread is started: every format's workers are the pool's, so the bound
  // on them holds for the whole process (see docs/design.md).
  {
    files: ['src/worker-pool/worker-pool.service.ts'],
    rules: { 'harness/no-direct-worker': 'off' },
  },
]);
