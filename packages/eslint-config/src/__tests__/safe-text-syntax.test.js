import { typescriptRuleTester } from '../testing/rule-tester.fake.js';
import { harnessPlugin } from '../plugin.js';

const tester = typescriptRuleTester({ ecmaVersion: 'latest', sourceType: 'module' });

/** Every code is one error of the rule's only message. */
function invalidWith(codes, count = 1) {
  return codes.map((code) => ({
    code,
    errors: Array.from({ length: count }, () => ({ messageId: 'm0' })),
  }));
}

tester.run('no-safe-text-cast', harnessPlugin.rules['no-safe-text-cast'], {
  valid: [
    'const text = plainTerminalText(raw);',
    'const value = raw as string;',
    'const rows = items as readonly Row[];',
    'const text: SafeText = plainTerminalText(raw);',
    "const text = 'x' satisfies SafeText;",
    'const widened = text as string;',
    'const map = raw as Record<string, string>;',
    'const text = raw as Escaped<string>;',
    // A `SafeText` in the operand, not in the type cast to, is no cast to it.
    'const value = wrap((text: SafeText) => text) as string;',
    'const value = (raw satisfies SafeText[]) as string;',
    // Known gaps, left to review (see rules.md): a cast through an alias of the type, and a
    // generic call that casts, which a selector cannot tell from `useMemo<SafeText>`.
    'type Escaped = SafeText;\nconst text = raw as Escaped;',
    'const text = id<SafeText>(raw);',
    'const rows = new Map<string, SafeText>();',
    "import type { SafeText } from './terminal-text.types.js';",
    "import { type SafeText, type Other as O } from './terminal-text.types.js';",
    "import type { Other as SafeText } from './other.js';",
  ],
  invalid: [
    // The type imported under another name hides the cast from this rule (message 1).
    ...[
      "import type { SafeText as S } from './terminal-text.types.js';",
      "import { type SafeText as S } from './terminal-text.types.js';",
      "import { SafeText as S } from './terminal-text.types.js';",
      "import { 'SafeText' as S } from './terminal-text.types.js';",
    ].map((code) => ({ code, errors: [{ messageId: 'm1' }] })),
    ...invalidWith([
      "const text = 'x' as SafeText;",
      'const text = raw as unknown as SafeText;',
      'const text = <SafeText>raw;',
      'const lines = raw as SafeText[];',
      'const text = (raw as SafeText) + other;',
      'const text = raw as SafeText | undefined;',
      'const text = raw as readonly SafeText[];',
      'const text = raw as Array<SafeText>;',
      'const text = raw as ReadonlyArray<SafeText>;',
      'const text = raw as Record<string, SafeText>;',
      'const text = raw as [SafeText];',
      'const text = raw as [string, ...SafeText[]];',
      'const text = raw as SafeText & {};',
      'const text = raw as t.SafeText;',
      'const text = raw as t.u.SafeText[];',
      'const text = raw as { text: SafeText };',
      'const text = raw as Promise<SafeText>;',
      'const text = <SafeText | undefined>raw;',
      'const text = <readonly SafeText[]>raw;',
    ]),
  ],
});

tester.run('no-trusted-safe-text', harnessPlugin.rules['no-trusted-safe-text'], {
  valid: [
    "import { plainTerminalText } from '../render/terminal-text.utils.js';",
    'const text = plainTerminalText(raw);',
    // A comment is not a use.
    '// trustedSafeText is the producer’s\nconst text = 1;',
    // A string that is no import, export or member name is just text.
    "const label = 'trustedSafeText';",
    "const found = name === 'trustedSafeText';",
    "report('trustedSafeText');",
    "const row = { 'trustedSafeText': 1 };",
    "const other = text['plainTerminalText'];",
    "import { plainTerminalText } from 'trustedSafeText';",
  ],
  invalid: [
    // An import names it twice (the imported and the local name only when they differ).
    ...invalidWith(["import { trustedSafeText } from '../render/terminal-text.utils.js';"], 2),
    ...invalidWith([
      "import { trustedSafeText as trust } from '../render/terminal-text.utils.js';",
      "import * as text from '../render/terminal-text.utils.js';\nconst safe = text.trustedSafeText(raw);",
      "import * as text from '../render/terminal-text.utils.js';\nconst safe = text['trustedSafeText'](raw);",
      "export { trustedSafeText as trust } from '../render/terminal-text.utils.js';",
      'const safe = trustedSafeText(raw);',
      'const trust = trustedSafeText;',
      "const safe = text?.['trustedSafeText'](raw);",
      "import { 'trustedSafeText' as trust } from '../render/terminal-text.utils.js';",
      "export { 'trustedSafeText' as trust } from '../render/terminal-text.utils.js';",
      "export { trust as 'trustedSafeText' } from '../render/terminal-text.utils.js';",
    ]),
  ],
});

tester.run('no-view-ink-text', harnessPlugin.rules['no-view-ink-text'], {
  valid: [
    "import { Box } from 'ink';",
    "import { Box, renderToString } from 'ink';",
    "import type { TextProps } from 'ink';",
    "import { Text } from './text.js';",
    "import { Text } from 'other-ink';",
    "export { Box } from 'ink';",
    "export { Text } from './text.js';",
  ],
  invalid: invalidWith([
    "import { Text } from 'ink';",
    "import { Box, Text } from 'ink';",
    "import { Text as Plain } from 'ink';",
    "import { Text as Plain, Box } from 'ink';",
    "import { type Text } from 'ink';",
    "import { Text } from 'ink/build/components/text';",
    "export { Text } from 'ink';",
    "export { Text as Plain } from 'ink';",
  ]),
});

tester.run('no-view-ink-input', harnessPlugin.rules['no-view-ink-input'], {
  valid: [
    "import { Box, Text, renderToString } from 'ink';",
    "import { useCursor } from 'ink';",
    "import { useInput } from './use-input.js';",
    "import { useInput } from 'other-ink';",
    "export { Box } from 'ink';",
    'const useInput = 1;',
  ],
  invalid: invalidWith([
    "import { useInput } from 'ink';",
    "import { Box, useFocus } from 'ink';",
    "import { useFocusManager } from 'ink';",
    "import { usePaste } from 'ink';",
    "import { useStdin } from 'ink';",
    "import { useApp } from 'ink';",
    "import { useInput as listen } from 'ink';",
    "import { useInput } from 'ink/build/hooks/use-input';",
    "export { useInput } from 'ink';",
    "import * as ink from 'ink';",
    "import ink from 'ink';",
    "export * from 'ink';",
    "const ink = await import('ink');",
    "import Text from 'ink/build/components/Text.js';",
  ]),
});

/** A case that is JSX. */
const JSX = { parserOptions: { ecmaFeatures: { jsx: true } } };

tester.run('no-view-output', harnessPlugin.rules['no-view-output'], {
  valid: [
    'const out = format(text);',
    "const label = 'console.log';",
    'const row = { console: 1 };\nconst shown = row.console;',
    'const stdout = [];\nstdout.push(1);',
    "const dir = process.cwd();\nconst home = process.env['HOME'];",
    "import { visibleWidth } from '@earendil-works/pi-tui';",
    "import { logger } from './console.js';",
    // A parameter named `console` is no use of it; a member of one is (a known false positive).
    'function f(console) {}',
    'const row = { log: 1, process: 2 };',
    'const [a, b] = [1, 2];\nconst out = a ? b : 0;',
    'const { console: c } = row;',
    // Known gaps, left to review (see rules.md).
    "const read = Reflect.get(globalThis, 'process');",
    'const key = pick();\nconst stream = process[key];',
    "const run = new Function('return process')();",
    "const run = eval('process');",
    "import { stdout } from './output.js';",
    'const process = { stdout: 1 };\nvoid process;',
  ],
  invalid: invalidWith([
    "process.stdout.write('x');",
    "process.stderr.write('x');",
    "process['stdout'].write('x');",
    'const { stdout } = process;',
    'const { stderr: err } = process;',
    "console.log('x');",
    "console.error('x');",
    'const log = console;',
    'sink = console;',
    'report(console);',
    "globalThis.console.log('x');",
    "globalThis.process.stdout.write('x');",
    "import { stdout } from 'node:process';",
    "import process from 'process';",
    "import { log } from 'node:console';",
    "const mod = await import('node:process');",
    // `process` and `console` taken as a value, however they are then used.
    "const p = process;\np.stdout.write('x');",
    'const { cwd } = process;',
    'sink = process;',
    'report(process);',
    "const read = Reflect.get(process, 'stdout');",
    "process[`stdout`].write('x');",
    "process[`stderr`].write('x');",
    'const holder = { log: console };',
    'const holder = { console };',
    'const holder = { stream: process };',
    'const list = [console];',
    'const list = [1, process];',
    'const pick = flag ? console : null;',
    'const pick = flag ? null : process;',
    'const pick = quiet || console;',
    'const pick = known && process;',
    'const pick = known ?? console;',
    'report(...[console]);',
    'report(...console);',
    'const copy = { ...process };',
  ]),
});

tester.run('no-view-imports', harnessPlugin.rules['no-view-imports'], {
  valid: [
    "import { Box } from 'ink';",
    "import { Box, Text } from 'ink';",
    "import { Box as Row } from 'ink';",
    "import { visibleWidth } from '@earendil-works/pi-tui';",
    "import { Static } from './static.js';",
    "import { Static } from 'other-ink';",
    "import { hyperlink } from './hyperlink.js';",
    "import { createElement } from 'react';\nconst node = createElement(Box, null);",
    "const node = createElement('div', null);",
    'const node = React.createElement(`div`, null);',
    "const node = createElement('inked', null);",
    { code: 'const node = <Box />;', languageOptions: JSX },
    { code: 'const node = <div />;', languageOptions: JSX },
    "export { Box } from 'ink';",
    // A tag held in a variable is left to review.
    'const node = createElement(tag, null);',
    // Not a load: a member or a name that is not `require`/`createRequire`.
    'const need = requirement.require;',
    'const make = createRequirement(url);',
    "import { createRequest } from './request.js';",
    // Left to review: other routes to a module.
    "const mod = process.getBuiltinModule('node:fs');",
    "const mod = await import('node:fs');",
  ],
  invalid: [
    // Names of Ink beyond `Box` and `Text`, or Ink whole (message 0; `no-view-ink-input` reports
    // the whole-module forms too, for its own reason).
    ...invalidWith([
      "import * as ink from 'ink';",
      "import ink from 'ink';",
      "import { Static } from 'ink';",
      "import { Box, Newline } from 'ink';",
      "import { Spacer } from 'ink';",
      "import { Transform } from 'ink';",
      "import { render } from 'ink';",
      "import { renderToString } from 'ink';",
      "import { renderToString as draw } from 'ink';",
      "import { type Instance } from 'ink';",
      "export { Static } from 'ink';",
    ]),
    // Names of the terminal's UI library beyond `visibleWidth`, or the module whole (message 1).
    ...[
      "import { hyperlink } from '@earendil-works/pi-tui';",
      "import { getCapabilities } from '@earendil-works/pi-tui';",
      "import { truncateToWidth } from '@earendil-works/pi-tui';",
      "import { visibleWidth, Text } from '@earendil-works/pi-tui';",
      "import { hyperlink } from '@earendil-works/pi-tui/utils';",
      "import * as tui from '@earendil-works/pi-tui';",
      "import tui from '@earendil-works/pi-tui';",
      "export * from '@earendil-works/pi-tui';",
      "const tui = await import('@earendil-works/pi-tui');",
    ].map((code) => ({ code, errors: [{ messageId: 'm1' }] })),
    // A host element created by its tag (message 2).
    ...[
      "const node = createElement('ink-text', null);",
      "const node = React.createElement('ink-box', null);",
      'const node = createElement(`ink-virtual-text`, null);',
      'const node = React.createElement(`ink-text`, null);',
    ].map((code) => ({ code, errors: [{ messageId: 'm2' }] })),
    {
      code: 'const node = <ink-text>x</ink-text>;',
      languageOptions: JSX,
      errors: [{ messageId: 'm2' }],
    },
    // A load by a route the lists do not read (message 3).
    ...[
      "const ink = require('ink');",
      "const fs = require('node:fs');",
      'const load = () => require(name);',
      "import ink = require('ink');",
      "import { createRequire } from 'node:module';",
      "import { createRequire as make } from 'node:module';",
      "import * as mod from 'node:module';\nconst load = mod.createRequire(import.meta.url);",
      'const load = createRequire(url);',
    ].map((code) => ({ code, errors: [{ messageId: 'm3' }] })),
  ],
});

// Each trigger (a hook, a whole module, a subpath) is told what to do about it.
const HOOKS = /`useInput`, `useFocus`, `useFocusManager`, `usePaste`, `useStdin` or `useApp`/;
const WHOLE_OR_SUBPATH = /whole-module or subpath import.*`import \{ Box \} from 'ink'`/;

tester.run('no-view-ink-input messages', harnessPlugin.rules['no-view-ink-input'], {
  valid: [],
  invalid: [
    "import { useApp } from 'ink';",
    "import * as ink from 'ink';",
    "import Text from 'ink/build/components/Text.js';",
  ].map((code) => ({ code, errors: [{ message: HOOKS }] })),
});

tester.run('no-view-ink-input subpath', harnessPlugin.rules['no-view-ink-input'], {
  valid: [],
  invalid: [
    "import Text from 'ink/build/components/Text.js';",
    "import * as ink from 'ink';",
    "import { useInput } from 'ink';",
  ].map((code) => ({ code, errors: [{ message: WHOLE_OR_SUBPATH }] })),
});
