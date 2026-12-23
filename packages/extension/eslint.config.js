import { baseConfig } from '@sheavly/eslint-config';

export default [
  ...baseConfig({ tsconfigRootDir: import.meta.dirname }),
  {
    // Nothing in the package reads presence but the module that builds it: a view is the same for
    // every UI. The composition (`ExtensionCapabilities`) is covered too.
    files: ['src/**/*.ts'],
    ignores: ['src/**/__tests__/**', 'src/testing/**'],
    rules: { 'harness/no-presence-in-view-writing': 'error' },
  },
  {
    // The live frames modules check a frame and hand it to the app's sink: they never store one.
    files: ['src/live/**/*.ts'],
    ignores: ['src/live/**/__tests__/**'],
    rules: { 'harness/no-live-frames-in-storage': 'error' },
  },
  {
    // The one module that builds `presence` and `onPresence` and reads the host's option.
    files: ['src/ui/ui-presence.utils.ts'],
    rules: { 'harness/no-presence-in-view-writing': 'off' },
  },
];
