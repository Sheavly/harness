// A framework-agnostic package (`@sheavly/ui-runtime`) runs in any UI: the terminal's Ink, a React
// DOM page, a plain text renderer, a test. Its source therefore imports no UI framework (`react`,
// `react-dom`, `ink`), no Node built-in (`node:` or bare, as a browser has none), and not the
// client, which is a transport only an app may use (`harness/imports` already refuses it for a
// workspace that does not depend on it; this says why, and holds if that dependency is ever added).
// The package spreads `frameworkAgnosticConfinement` into its config. Its test files and `*.fake.ts`
// files are not held to it (a test reads a fixture file, a fake may use the test runner), but a
// source file may not import one, so neither is a way round it. A file in a folder named `testing`
// that is not a fake is held to it.
//
// The React binding (`@sheavly/ui-react`) is the one package that runs under every React renderer
// (the terminal's Ink reconciler, React DOM, a test renderer) and so imports `react` itself, but
// nothing that ties it to one renderer: no `react-dom`, no `ink`, no renderer that is only a test
// tool, no Node built-in and not the client. It spreads `reactBindingConfinement`, the same block
// with `react` allowed. Both blocks come from one function, so the rest of the rule (the dynamic
// import, `require` and `getBuiltinModule` routes, the fakes) cannot drift between them.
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
/**
 * What a React binding may not import besides `react`: the renderers it would be tied to
 * (`react-dom`, `ink`, `react-native`, and `react-reconciler`, which builds a new one), and the
 * test tools (`react-test-renderer`, `ink-testing-library`) that only its fakes may use.
 */
const REACT_BINDING_FRAMEWORKS = [
  'react-dom',
  'ink',
  'react-native',
  'react-reconciler',
  'react-test-renderer',
  'ink-testing-library',
];

const MESSAGE =
  'A framework-agnostic package imports no UI framework (`react`, `react-dom`, `ink`), no Node built-in (`node:` or bare) and no `@sheavly/client`: it runs in any UI. Take what it needs as a port an app wires (`ViewFeed`), and inject anything that needs time or I/O.';
const REACT_BINDING_MESSAGE =
  "The React binding imports `react` and nothing that ties it to one renderer: no `react-dom`, `ink`, `react-native` or `react-reconciler`, no `react-test-renderer` or `ink-testing-library` (test tools: only its fakes use them), no Node built-in (`node:` or bare) and no `@sheavly/client`. Host primitives (`<Box>`, `<div>`) belong to each app's own components, which it passes in as a catalogue.";
/** What only a test imports: a `testing` folder and a `.fake` file, which may use Node or the test runner. */
const FAKES = ['**/testing/**', '**/*.fake', '**/*.fake.*'];
const FAKES_MESSAGE =
  'A framework-agnostic package keeps its fakes to its tests: a fake may use Node or the test runner, so a source file that imports one would reach them.';
const STATIC_MESSAGE = 'Import statically, so lint sees what the package depends on.';

/**
 * The confinement block for a package that may not import `frameworks` (each with its subpaths),
 * the client or any Node built-in, saying `message` when it refuses one.
 */
function confinementFor(params) {
  const { frameworks, message } = params;
  const refused = [...frameworks, ...TRANSPORTS, ...BUILTINS];

  return {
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
          paths: refused.map((name) => ({ name, message })),
          patterns: [
            { group: [...refused.map((name) => `${name}/*`), 'node:*'], message },
            { group: FAKES, message: FAKES_MESSAGE },
          ],
        },
      ],
      // `process.getBuiltinModule('fs')` loads a built-in past the import patterns. This replaces the
      // stream confinement's property options for the package, so they are repeated. The same call
      // through `globalThis.process` or another object is the syntax selector below.
      'no-restricted-properties': [
        'error',
        { object: 'process', property: 'getBuiltinModule', message },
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
          message,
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
}

/** A runtime that runs in any UI: imports no framework at all, `react` included. */
export const frameworkAgnosticConfinement = confinementFor({
  frameworks: FRAMEWORKS,
  message: MESSAGE,
});

/** The React binding: `react` is allowed, a renderer (`react-dom`, `ink`) is not. */
export const reactBindingConfinement = confinementFor({
  frameworks: REACT_BINDING_FRAMEWORKS,
  message: REACT_BINDING_MESSAGE,
});
