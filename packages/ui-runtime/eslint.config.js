import { baseConfig, frameworkAgnosticConfinement } from '@sheavly/eslint-config';

export default [
  ...baseConfig({ tsconfigRootDir: import.meta.dirname }),
  // The runtime runs in any UI: no react, react-dom, ink, node: module or client in its source.
  frameworkAgnosticConfinement,
];
