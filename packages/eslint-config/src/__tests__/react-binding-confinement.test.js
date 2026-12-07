import path from 'node:path';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';
import {
  frameworkAgnosticConfinement,
  reactBindingConfinement,
} from '../framework-agnostic-confinement.js';
import { brokenRules, messagesFor, resolvedRules } from '../testing/confinement-lint.fake.js';
import { sourceFilesUnder } from '../testing/source-files.fake.js';

const UI_REACT = path.resolve(import.meta.dirname, '../../../ui-react');
const IMPORTS = 'no-restricted-imports';
const PROPERTIES = 'no-restricted-properties';
const SYNTAX = 'no-restricted-syntax';
const CONFINED = [IMPORTS, PROPERTIES, SYNTAX];
const eslint = new ESLint({ cwd: UI_REACT });

/** A rule's options with every `message` taken out: what is refused, not what it says. */
function withoutMessages(options) {
  return JSON.parse(
    JSON.stringify(options, (key, value) => (key === 'message' ? undefined : value)),
  );
}

/** The ids of the rules `code` breaks, linted with `reactBindingConfinement`'s rules. */
function broken(code) {
  return brokenRules({ rules: reactBindingConfinement.rules, code, filename: 'binding.js' });
}

/** Each confinement rule as the package's real config resolves it for `file`. */
function resolvedFor(file) {
  return resolvedRules({ eslint, cwd: UI_REACT, file, ruleNames: CONFINED });
}

/** The confinement messages the real config reports for `code` as a source file of the package. */
async function lintAsSource(code) {
  const [result] = await eslint.lintText(code, {
    // A file of the package, so the typed program has it; its code is replaced by `code`.
    filePath: path.join(UI_REACT, 'src/views/views.helper.ts'),
  });

  return result.messages.filter((message) => CONFINED.includes(message.ruleId));
}

describe('reactBindingConfinement', () => {
  it.each([
    ["import { createRoot } from 'react-dom/client';"],
    ["import { render } from 'react-dom';"],
    ["import { flushSync } from 'react-dom/server';"],
    ["import { Box } from 'ink';"],
    ["import { Text } from 'ink/build/components/text';"],
    ["import { create } from 'react-test-renderer';"],
    ["import { View } from 'react-native';"],
    ["import { View } from 'react-native/Libraries/Components/View/View';"],
    ["import Reconciler from 'react-reconciler';"],
    ["import { constants } from 'react-reconciler/constants';"],
    ["import { render } from 'ink-testing-library';"],
    ["import { Client } from '@sheavly/client';"],
    ["import { connect } from '@sheavly/client/client/client.helper';"],
    ["import { readFile } from 'node:fs/promises';"],
    ["import { readFile } from 'fs';"],
    ["import path from 'path';"],
    ["export { readFile } from 'node:fs';"],
  ])('refuses %s', (code) => {
    expect(broken(code)).toEqual([IMPORTS]);
  });

  it.each([
    ["const dom = await import('react-dom');", SYNTAX],
    ["const dom = require('react-dom');", SYNTAX],
    ["globalThis.require('ink');", SYNTAX],
    ["process.getBuiltinModule('node:fs');", PROPERTIES],
    ["import { readFileSync } from '../testing/files.fake.js';", IMPORTS],
    ["import { helper } from '../testing/helper.js';", IMPORTS],
  ])('refuses the way round the static imports: %s', (code, rule) => {
    expect(broken(code)).toEqual([rule]);
  });

  it.each([
    "import { useSyncExternalStore } from 'react';",
    "import { jsx } from 'react/jsx-runtime';",
    "import { createElement } from 'react';",
    "import { renderTree } from '@sheavly/ui-runtime/render/render.utils';",
    "import { viewText } from '@sheavly/protocol/view/view-text.utils';",
    "import { reactive } from 'reactive-lib';",
    "import { inkjs } from 'inkjs';",
    "import { native } from 'react-native-like';",
    "import { testing } from 'ink-testing';",
    "import { dom } from './react-dom/react-dom.utils.js';",
    'process.env.NODE_ENV;',
  ])('accepts what runs under any React renderer: %s', (code) => {
    expect(broken(code)).toEqual([]);
  });

  it('names what to do instead: the renderer is the app’s', () => {
    const [message] = messagesFor({
      rules: reactBindingConfinement.rules,
      code: "import { Box } from 'ink';",
      filename: 'binding.js',
    });

    expect(message.message).toContain('belong to each app');
  });

  it('is the agnostic confinement with `react` allowed and nothing else changed', () => {
    expect(broken("import React from 'react';")).toEqual([]);
    expect(reactBindingConfinement.files).toEqual(frameworkAgnosticConfinement.files);
    expect(reactBindingConfinement.ignores).toEqual(frameworkAgnosticConfinement.ignores);

    for (const rule of [PROPERTIES, SYNTAX]) {
      expect(withoutMessages(reactBindingConfinement.rules[rule]), rule).toEqual(
        withoutMessages(frameworkAgnosticConfinement.rules[rule]),
      );
    }
  });

  it('leaves the runtime’s own confinement refusing `react`', () => {
    expect(
      brokenRules({
        rules: frameworkAgnosticConfinement.rules,
        code: "import React from 'react';",
        filename: 'runtime.js',
      }),
    ).toEqual([IMPORTS]);
  });
});

describe('the confinement in the ui-react package', () => {
  it('holds, with its own options, for every source file of the package', async () => {
    const sources = sourceFilesUnder({ root: UI_REACT, folder: 'src' }).filter(
      (file) => file.endsWith('.ts') || file.endsWith('.tsx'),
    );
    const expected = Object.fromEntries(
      CONFINED.map((rule) => [rule, reactBindingConfinement.rules[rule].slice(1)]),
    );

    expect(sources.length).toBeGreaterThan(5);

    for (const file of sources) expect(await resolvedFor(file), file).toEqual(expected);
  });

  it.each([
    "import { createRoot } from 'react-dom/client';",
    "import { render } from 'ink';",
    "import { create } from 'react-test-renderer';",
    "import { View } from 'react-native';",
    "import Reconciler from 'react-reconciler';",
    "import { render } from 'ink-testing-library';",
    "import { connect } from '@sheavly/client/client/client.helper';",
    "import { readFileSync } from 'node:fs';",
    "export const load = () => import('react-dom');",
  ])('reports %s as a source file of the package, through its real config', async (code) => {
    expect((await lintAsSource(`${code}\n`)).length).toBeGreaterThan(0);
  });

  it('reports nothing for react, the runtime and the protocol', async () => {
    const code = [
      "import { useSyncExternalStore } from 'react';",
      "import { renderTree } from '@sheavly/ui-runtime/render/render.utils';",
      "import { viewText } from '@sheavly/protocol/view/view-text.utils';",
      'export const used = [useSyncExternalStore, renderTree, viewText];',
      '',
    ].join('\n');

    expect(await lintAsSource(code)).toEqual([]);
  });

  it('is off for its tests and fakes, which use the test runner and the test renderer', async () => {
    for (const file of [
      'src/surface/__tests__/surface.helper.test.tsx',
      'src/testing/react-render.fake.ts',
    ]) {
      expect(await resolvedFor(file), file).toEqual({
        [IMPORTS]: 'off',
        [PROPERTIES]: expect.anything(),
        [SYNTAX]: 'off',
      });
    }
  });
});
