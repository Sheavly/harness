import { baseConfig, frameworkAgnosticConfinement } from '@sheavly/eslint-config';

export default [
  ...baseConfig({ tsconfigRootDir: import.meta.dirname }),
  // The package runs in a browser too (the reference presenters normalise a message in the web
  // UI): its source imports no `node:` module, no UI framework and no client. Its tests and fakes
  // are not held to it.
  frameworkAgnosticConfinement,
];
