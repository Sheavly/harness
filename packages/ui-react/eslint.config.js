import { baseConfig, reactBindingConfinement } from '@sheavly/eslint-config';

export default [
  ...baseConfig({ tsconfigRootDir: import.meta.dirname }),
  // The binding runs under any React renderer: `react` yes, `react-dom`, `ink`, the client and
  // Node built-ins no, in its source (its tests and fakes may use the test runner and renderer).
  reactBindingConfinement,
  // `react-test-renderer` is the one renderer that runs React 19 with no DOM and no Ink, and React
  // marks all of it deprecated. Only this fake may import it, so the rest of the package (and
  // every app that reuses the fakes) never touches a deprecated API.
  {
    files: ['src/testing/react-render.fake.ts'],
    rules: { '@typescript-eslint/no-deprecated': 'off' },
  },
];
