import { baseConfig } from '@sheavly/eslint-config';

export default baseConfig({
  tsconfigRootDir: import.meta.dirname,
  // The page's entry point, named by `index.html`: a file without a kind.
  entryFiles: ['src/shell/main.ts'],
});
