import { defineConfig } from 'eslint/config';
import { baseConfig } from '@sheavly/eslint-config';

export default defineConfig([
  ...baseConfig({ tsconfigRootDir: import.meta.dirname }),
  // The browser's profile is a fresh private folder in the system's temp folder that exists for
  // one run and is removed with it: it holds no user data and is nobody's store.
  {
    files: ['src/driver/profile-dir.helper.ts'],
    rules: { 'harness/no-direct-file-writes': 'off' },
  },
]);
