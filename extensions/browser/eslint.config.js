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
  {
    // Nothing reaches Playwright, opens a page or moves one but the driver files: every address
    // and request is put to the URL policy and the approval gate there.
    files: ['src/**/*.ts'],
    ignores: ['src/**/__tests__/**', 'src/testing/**'],
    rules: { 'harness/no-browser-navigation-outside-driver': 'error' },
  },
  {
    // The driver files, named by their role: the only code that calls Playwright.
    files: ['src/driver/playwright-*.service.ts', 'src/driver/playwright-*.types.ts'],
    rules: { 'harness/no-browser-navigation-outside-driver': 'off' },
  },
]);
