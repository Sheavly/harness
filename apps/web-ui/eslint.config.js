import { defineConfig } from 'eslint/config';
import { baseConfig, webUiConfinement } from '@sheavly/eslint-config';

export default defineConfig([
  ...baseConfig({
    tsconfigRootDir: import.meta.dirname,
    // The page's entry point, named by `index.html`: a file without a kind.
    entryFiles: ['src/shell/main.ts'],
  }),
  // The page writes no HTML or code from a string and keeps nothing in web storage.
  ...webUiConfinement,
]);
