// The terminal draws every string through `SafeText` (`apps/terminal/src/render/terminal-text.types.ts`),
// a branded string only `plainTerminalText` makes. The type stops a raw string; these rules stop
// what a type cannot: a cast that brands one, the one function that brands without escaping, and a
// view that draws in Ink's `<Text>` or reads input. Each is its own `harness/*` rule, enabled for
// the terminal app in its eslint.config.js with a `files:` list of the exceptions, because a rule
// set by several blocks keeps only the last block's options (`no-restricted-*`) and would lose
// these in the folders that already set their own.

/** Ink and its subpaths (`ink/build/...`), as a source. */
const INK = '/^ink(\\u002F.*)?$/';
/** The Ink hooks that read the keyboard or a paste, take focus, hold the input stream or quit the app. */
const INK_INPUT_HOOKS = '/^(useInput|useFocus|useFocusManager|usePaste|useStdin|useApp)$/';

/** A named import or re-export of `name` from Ink, under any alias. */
function inkName(name) {
  return [
    `ImportDeclaration[source.value=${INK}] > ImportSpecifier[imported.name=${name}]`,
    `ExportNamedDeclaration[source.value=${INK}] > ExportSpecifier[local.name=${name}]`,
  ].join(', ');
}

/** Ink taken whole (a namespace, a default, `export *`, `import()`), which hides which names are used. */
const WHOLE_INK = [
  `ImportDeclaration[source.value=${INK}] > :matches(ImportNamespaceSpecifier, ImportDefaultSpecifier)`,
  `ExportAllDeclaration[source.value=${INK}]`,
  `ImportExpression[source.value=${INK}]`,
].join(', ');

/** A reference to the type `SafeText`: bare, or the last name of a qualified one (`t.SafeText`). */
const SAFE_TEXT_REFERENCE =
  "TSTypeReference[typeName.name='SafeText'], TSTypeReference[typeName.right.name='SafeText']";

const CAST_MESSAGE =
  'Do not cast to `SafeText`: a cast brands text no one escaped, which is what the type rules out. Make it with `plainTerminalText` (`apps/terminal/src/render/terminal-text.utils.ts`), or with `terminalBlock` / `terminalLine` (`safe-lines.utils.ts`) for a block or a line. The cast lives in that one file. This sees a cast (`as`, `<T>x`, `as unknown as T`) to a type that holds a `SafeText` anywhere (`SafeText[]`, `SafeText | undefined`, `Array<SafeText>`, `Record<string, SafeText>`, `[SafeText]`, `t.SafeText`); importing the type under another name (`import type { SafeText as S }`) is refused; a cast through an alias made by `type Escaped = SafeText`, and a generic call that casts (`id<SafeText>(raw)`), are left to review.';
const TRUSTED_MESSAGE =
  'Do not use `trustedSafeText`: it brands text without escaping it. Escape with `plainTerminalText` (`apps/terminal/src/render/terminal-text.utils.ts`). Only the code that writes its own styling around text it already escaped uses it, and that is a short list of `files:` exceptions in apps/terminal/eslint.config.js: add one only with its reason.';
const TEXT_MESSAGE =
  "A view does not draw in Ink's `<Text>` itself: it gives `ViewText`, `ViewRow` or `ViewPaintedRow` (`apps/terminal/src/views/`) a `SafeText`, so an unescaped string cannot be drawn. The few files that draw a `<Text>` of their own, from text this module escaped, are a `files:` list in apps/terminal/eslint.config.js: add one only with its reason.";
const INPUT_MESSAGE =
  "A view draws what it is given and reads no input: no `useInput`, `useFocus`, `useFocusManager`, `usePaste`, `useStdin` or `useApp`, and no whole-module import of Ink (`import * as ink`, a default import, `export * from 'ink'`, `import('ink')`, a default import from a subpath such as `ink/build/components`), which would hide them. For a whole-module or subpath import, import the names you draw with from `ink` itself (`import { Box } from 'ink'`). The catalogue is inert until terminal interaction exists; the chat's screens read the keyboard, not a view.";

/** The terminal's UI library and its subpaths, as a source. */
const PI_TUI = '/^@earendil-works\\u002Fpi-tui(\\u002F.*)?$/';
/** The Ink components a view's source draws with: `Text` is confined by `no-view-ink-text`. */
const VIEW_INK_NAMES = '/^(Box|Text)$/';
/** What a view takes from the terminal UI library: it measures a string's cells, nothing else. */
const VIEW_PI_TUI_NAMES = '/^visibleWidth$/';
const STDIO_STREAMS = '/^(stdout|stderr)$/';
/** An identifier that is the global `process` or `console`, taken as a value. */
const OUTPUT_GLOBAL = '[name=/^(process|console)$/]';
/** The modules that print or hold the output streams. */
const OUTPUT_MODULES = '/^(node:)?(process|console)$/';

/** Names imported or re-exported from `source` that are not in `allowed`, or the module taken whole. */
function importsBeyond(params) {
  const { source, allowed } = params;

  return [
    `ImportDeclaration[source.value=${source}] > ImportSpecifier:not([imported.name=${allowed}])`,
    `ExportNamedDeclaration[source.value=${source}] > ExportSpecifier:not([local.name=${allowed}])`,
    `ImportDeclaration[source.value=${source}] > :matches(ImportNamespaceSpecifier, ImportDefaultSpecifier)`,
    `ExportAllDeclaration[source.value=${source}]`,
    `ImportExpression[source.value=${source}]`,
  ].join(', ');
}

const OUTPUT_MESSAGE =
  "A view draws into the frame its component returns and writes nowhere else: no `process.stdout`, `process.stderr` or `console`, and no `process` or `console` taken as a value (a member, a computed or template key, `const p = process`, an assignment, an argument, a spread, an object property, an array element, a branch of `?:` or `||`). A write to the terminal from a view skips the attribution frame and the escaping every string passes. Return a component, or draw text through `ViewText`, `ViewRow` or `ViewPaintedRow`. Left to review: a stream a view is handed from elsewhere, `Reflect.get(globalThis, 'process')`, a computed key that is not a literal, `new Function` and `eval`. A parameter or variable named `console` is read as the global.";
const IMPORTS_MESSAGE =
  'A view imports only the Ink names it draws with (`Box` and `Text`, `Text` confined by `harness/no-view-ink-text`) and `visibleWidth` from `@earendil-works/pi-tui`: other Ink exports (`Static`, `Transform`, `render`, `renderToString`, `Newline`...) and other terminal-library functions (`hyperlink`, `getCapabilities`, `truncateToWidth`, `Text`...) draw or write outside the escaped, framed path. A link goes through `linkedLabel` (`apps/terminal/src/links/links.helper.ts`). Tests and fakes of the views are exempt (a test renders with `renderToString`). To add a name, add it to the lists in `packages/eslint-config/src/rules/safe-text-syntax.js`, with its reason.';
const TAG_MESSAGE =
  "A view does not create an Ink host element by its tag (`createElement('ink-text')`, `<ink-text>`): it bypasses `<Text>` and the primitives that take `SafeText`. Use `Box`, or `ViewText`, `ViewRow` or `ViewPaintedRow`. This sees a string, a template or a JSX tag that starts `ink-`; a tag held in a variable is left to review.";

const REQUIRE_MESSAGE =
  "A view imports with `import` so the lists of `harness/no-view-imports` can read what it takes: no `require(...)`, `import x = require(...)` or `createRequire`, which load Ink or the terminal library by a route the lists do not see. Left to review: `process.getBuiltinModule`, `module.require` and a dynamic `import()` of anything but Ink and the terminal library (`import('ink')` is refused by `harness/no-view-ink-input`).";
const ALIAS_MESSAGE =
  "Import `SafeText` under its own name: `import type { SafeText as S }` hides the type from `harness/no-safe-text-cast`, which reads the name. Write `import type { SafeText } from '...'`.";

export const SAFE_TEXT_SYNTAX_RULES = {
  // The output streams and `console`, in a view: a view is drawn, not printed. `process` and
  // `console` are seen as the object of a member (`console.log`, `process.stdout`, a computed
  // literal or template key) and as a value: declared from, assigned, passed, spread, an object
  // property or array element, a branch of `?:`, `||`, `&&`, `??` (so `const p = process` and a
  // destructuring of `process` are refused whole); also an import of `node:process` or
  // `node:console`, and `globalThis.process` / `globalThis.console`.
  'no-view-output': [
    {
      selector: [
        "MemberExpression[object.name='console']",
        `MemberExpression[object.name='process'][property.name=${STDIO_STREAMS}]`,
        `MemberExpression[object.name='process'][computed=true][property.value=${STDIO_STREAMS}]`,
        `MemberExpression[object.name='process'][computed=true][property.type='TemplateLiteral'][property.expressions.length=0][property.quasis.0.value.cooked=${STDIO_STREAMS}]`,
        "MemberExpression[object.name='globalThis'][property.name=/^(console|process)$/]",
        `ImportDeclaration[source.value=${OUTPUT_MODULES}]`,
        `ExportNamedDeclaration[source.value=${OUTPUT_MODULES}]`,
        `ImportExpression[source.value=${OUTPUT_MODULES}]`,
        `VariableDeclarator > .init${OUTPUT_GLOBAL}`,
        `AssignmentExpression > .right${OUTPUT_GLOBAL}`,
        `CallExpression > .arguments${OUTPUT_GLOBAL}`,
        `SpreadElement > .argument${OUTPUT_GLOBAL}`,
        `ObjectExpression > Property > .value${OUTPUT_GLOBAL}`,
        `ArrayExpression > ${OUTPUT_GLOBAL}`,
        `ConditionalExpression > .consequent${OUTPUT_GLOBAL}`,
        `ConditionalExpression > .alternate${OUTPUT_GLOBAL}`,
        `LogicalExpression > .left${OUTPUT_GLOBAL}`,
        `LogicalExpression > .right${OUTPUT_GLOBAL}`,
      ].join(', '),
      message: OUTPUT_MESSAGE,
    },
  ],
  // Which names a view's source takes from Ink and the terminal's UI library, and the Ink host
  // elements it may not create by tag. Tests and fakes of the views are exempt in the confinement.
  'no-view-imports': [
    {
      selector: importsBeyond({ source: INK, allowed: VIEW_INK_NAMES }),
      message: IMPORTS_MESSAGE,
    },
    {
      selector: importsBeyond({ source: PI_TUI, allowed: VIEW_PI_TUI_NAMES }),
      message: IMPORTS_MESSAGE,
    },
    {
      selector: [
        "CallExpression[callee.name='createElement'][arguments.0.value=/^ink-/]",
        "CallExpression[callee.property.name='createElement'][arguments.0.value=/^ink-/]",
        "CallExpression[callee.name='createElement'][arguments.0.quasis.0.value.cooked=/^ink-/]",
        "CallExpression[callee.property.name='createElement'][arguments.0.quasis.0.value.cooked=/^ink-/]",
        'JSXOpeningElement[name.name=/^ink-/]',
      ].join(', '),
      message: TAG_MESSAGE,
    },
    {
      selector: [
        "CallExpression[callee.name='require']",
        "TSImportEqualsDeclaration[moduleReference.type='TSExternalModuleReference']",
        "ImportSpecifier[imported.name='createRequire']",
        "CallExpression[callee.name='createRequire']",
        "MemberExpression[property.name='createRequire']",
      ].join(', '),
      message: REQUIRE_MESSAGE,
    },
  ],
  // A cast (`as`, `<T>x`) whose type is, or holds anywhere, a reference to `SafeText` (bare or
  // qualified, `t.SafeText`), in any file of the terminal but the producer. `x satisfies SafeText`
  // brands nothing (the compiler checks it), so it needs no selector.
  'no-safe-text-cast': [
    {
      selector: [
        `:matches(TSAsExpression, TSTypeAssertion) > .typeAnnotation:matches(${SAFE_TEXT_REFERENCE})`,
        `:matches(TSAsExpression, TSTypeAssertion) > .typeAnnotation :matches(${SAFE_TEXT_REFERENCE})`,
      ].join(', '),
      message: CAST_MESSAGE,
    },
    {
      selector: [
        "ImportSpecifier[imported.name='SafeText']:not([local.name='SafeText'])",
        "ImportSpecifier[imported.value='SafeText']:not([local.name='SafeText'])",
      ].join(', '),
      message: ALIAS_MESSAGE,
    },
  ],
  // The name as an identifier (an import under any alias, a call, `ns.trustedSafeText`), an import
  // or export specifier written as a string, a computed member (`ns['trustedSafeText']`) and a
  // re-export. A string that is none of these is just text.
  'no-trusted-safe-text': [
    {
      selector: [
        "Identifier[name='trustedSafeText']",
        "ImportSpecifier[imported.value='trustedSafeText']",
        "ExportSpecifier[local.value='trustedSafeText']",
        "ExportSpecifier[exported.value='trustedSafeText']",
        "MemberExpression[computed=true][property.value='trustedSafeText']",
      ].join(', '),
      message: TRUSTED_MESSAGE,
    },
  ],
  'no-view-ink-text': [{ selector: inkName("'Text'"), message: TEXT_MESSAGE }],
  'no-view-ink-input': [
    { selector: `${inkName(INK_INPUT_HOOKS)}, ${WHOLE_INK}`, message: INPUT_MESSAGE },
  ],
};
