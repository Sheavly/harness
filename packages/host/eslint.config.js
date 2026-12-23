import { baseConfig, conversationChannelConfinement } from '@sheavly/eslint-config';

export default [
  ...baseConfig({ tsconfigRootDir: import.meta.dirname }),
  // The subscription code serves a conversation's own channels by name, through the family.
  conversationChannelConfinement,
  {
    // The live frames hub keeps a frame in memory until it is read or replaced, and never stores it.
    files: ['src/live/**/*.ts'],
    ignores: ['src/live/**/__tests__/**'],
    rules: { 'harness/no-live-frames-in-storage': 'error' },
  },
];
