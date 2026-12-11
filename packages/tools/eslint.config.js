import { defineConfig } from 'eslint/config';
import { baseConfig } from '@sheavly/eslint-config';

export default defineConfig([
  ...baseConfig({ tsconfigRootDir: import.meta.dirname }),
  // The history tools take a `session` id because search hits show session ids; moving them to
  // node ids is a separate change.
  {
    files: ['src/history/history.tool.ts'],
    rules: { 'harness/tool-schema-node-ids': 'off' },
  },
]);
