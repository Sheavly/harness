// A framework-agnostic package (`@sheavly/ui-runtime`) runs in any UI: the terminal's Ink, a React
// DOM page, a plain text renderer, a test. Its source therefore imports no UI framework (`react`,
// `react-dom`, `ink`), no Node built-in (`node:` or bare, as a browser has none), and not the
// client, which is a transport only an app may use (`harness/imports` already refuses it for a
// workspace that does not depend on it; this says why, and holds if that dependency is ever added).
// The package spreads `frameworkAgnosticConfinement` into its config. Its test files and `*.fake.ts`
// files are not held to it (a test reads a fixture file, a fake may use the test runner), but a
// source file may not import one, so neither is a way round it. A file in a folder named `testing`
// that is not a fake is held to it.
import { builtinModules } from 'node:module';
import { STREAM_ACCESSOR_RESTRICTIONS } from './stream-confinement.js';

/** The UI frameworks, each with its subpaths (`react/jsx-runtime`, `react-dom/client`). */
const FRAMEWORKS = ['react', 'react-dom', 'ink'];
/** The client, a transport: its entry points are the package's name and every subpath of it. */
const TRANSPORTS = ['@sheavly/client'];
/** A Node built-in has no `node:` prefix when written bare (`fs`) and may have subpaths (`fs/promises`). */
const BUILTINS = builtinModules.filter(
  (name) => !name.startsWith('_') && !name.startsWith('node:') && !name.includes('/'),
);
/** Every module name the package may not import, bare. */
const REFUSED = [...FRAMEWORKS, ...TRANSPORTS, ...BUILTINS];

const MESSAGE =
  'A framework-agnostic package imports no UI framework (`react`, `react-dom`, `ink`), no Node built-in (`node:` or bare) and no `@sheavly/client`: it runs in any UI. Take what it needs as a port an app wires (`ViewFeed`), and inject anything that needs time or I/O.';
/** What only a test imports: a `testing` folder and a `.fake` file, which may use Node or the test runner. */
const FAKES = ['**/testing/**', '**/*.fake', '**/*.fake.*'];
const FAKES_MESSAGE =
  'A framework-agnostic package keeps its fakes to its tests: a fake may use Node or the test runner, so a source file that imports one would reach them.';
const STATIC_MESSAGE = 'Import statically, so lint sees what the package depends on.';

export const frameworkAgnosticConfinement = {
  files: ['src/**/*.{ts,tsx,js,mjs}'],
  // Test files and fakes only (not any file under a folder named `testing`): a test may read a file
  // and a fake may use the test runner. A source file may not import one (see FAKES), so a fake
  // that reaches `node:` cannot be a way round the rule.
  ignores: [
    'src/**/__tests__/**',
    'src/**/*.test.{ts,tsx,js,mjs}',
    'src/**/*.fake.{ts,tsx,js,mjs}',
  ],
  rules: {
    // Exact names for the bare modules and `<name>/*` for their subpaths, not the bare name as a
    // pattern: a pattern `events` would also match `./events/events.utils.js` in the package.
    'no-restricted-imports': [
      'error',
      {
        paths: REFUSED.map((name) => ({ name, message: MESSAGE })),
        patterns: [
          { group: [...REFUSED.map((name) => `${name}/*`), 'node:*'], message: MESSAGE },
          { group: FAKES, message: FAKES_MESSAGE },
        ],
      },
    ],
    // `process.getBuiltinModule('fs')` loads a built-in past the import patterns. This replaces the
    // stream confinement's property options for the package, so they are repeated. The same call
    // through `globalThis.process` or another object is the syntax selector below.
    'no-restricted-properties': [
      'error',
      { object: 'process', property: 'getBuiltinModule', message: MESSAGE },
      ...STREAM_ACCESSOR_RESTRICTIONS,
    ],
    // A dynamic import or any use of `require` would get past the static patterns above. A property
    // or key that happens to be named `require` is not the function.
    'no-restricted-syntax': [
      'error',
      { selector: 'ImportExpression', message: STATIC_MESSAGE },
      {
        selector:
          "MemberExpression:not([object.name='process']):matches([computed=false][property.name='getBuiltinModule'], [computed=true][property.value='getBuiltinModule'])",
        message: MESSAGE,
      },
      {
        selector:
          "MemberExpression[object.name='globalThis']:matches([computed=false][property.name='require'], [computed=true][property.value='require'])",
        message: STATIC_MESSAGE,
      },
      {
        selector:
          "Identifier[name='require']:not(MemberExpression[computed=false] > Identifier.property, Property[computed=false] > Identifier.key)",
        message: STATIC_MESSAGE,
      },
    ],
  },
};
