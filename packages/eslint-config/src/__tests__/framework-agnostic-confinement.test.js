import path from 'node:path';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';
import { frameworkAgnosticConfinement } from '../framework-agnostic-confinement.js';
import { brokenRules, messagesFor, resolvedRules } from '../testing/confinement-lint.fake.js';
import { sourceFilesUnder } from '../testing/source-files.fake.js';

const UI_RUNTIME = path.resolve(import.meta.dirname, '../../../ui-runtime');
const IMPORTS = 'no-restricted-imports';
const PROPERTIES = 'no-restricted-properties';
const SYNTAX = 'no-restricted-syntax';
const CONFINED = [IMPORTS, PROPERTIES, SYNTAX];
const eslint = new ESLint({ cwd: UI_RUNTIME });

/** The ids of the rules `code` breaks, linted with `frameworkAgnosticConfinement`'s rules. */
function broken(code) {
  return brokenRules({ rules: frameworkAgnosticConfinement.rules, code, filename: 'runtime.js' });
}

/** Each confinement rule as the package's real config resolves it for `file`. */
function resolvedFor(file) {
  return resolvedRules({ eslint, cwd: UI_RUNTIME, file, ruleNames: CONFINED });
}

/**
 * Every source file of the package at `root` has the confinement's own options, as the package's
 * real config (`linter`) resolves them: at least `atLeast` files, so an empty list proves nothing.
 */
async function expectConfinedSources(params) {
  const { root, linter, atLeast } = params;
  const sources = sourceFilesUnder({ root, folder: 'src' }).filter((file) => file.endsWith('.ts'));
  const expected = Object.fromEntries(
    CONFINED.map((rule) => [rule, frameworkAgnosticConfinement.rules[rule].slice(1)]),
  );

  expect(sources.length).toBeGreaterThan(atLeast);

  for (const file of sources) {
    const resolved = await resolvedRules({ eslint: linter, cwd: root, file, ruleNames: CONFINED });

    expect(resolved, file).toEqual(expected);
  }
}

/** The messages the real config reports for `code` as a source file of the package. */
async function lintAsSource(code) {
  const [result] = await eslint.lintText(code, {
    // A file of the package, so the typed program has it; its code is replaced by `code`.
    filePath: path.join(UI_RUNTIME, 'src/runtime/runtime-placement.utils.ts'),
  });

  return result.messages.filter((message) => CONFINED.includes(message.ruleId));
}

describe('frameworkAgnosticConfinement', () => {
  it.each([
    ["import React from 'react';"],
    ["import { jsx } from 'react/jsx-runtime';"],
    ["import { createRoot } from 'react-dom/client';"],
    ["import { render } from 'react-dom';"],
    ["import { Box } from 'ink';"],
    ["import { Text } from 'ink/build/components/text';"],
    ["import { readFile } from 'node:fs/promises';"],
    ["import path from 'node:path';"],
    ["import { test } from 'node:test';"],
    ["import { readFile } from 'fs';"],
    ["import { readFile } from 'fs/promises';"],
    ["import path from 'path';"],
    ["import { EventEmitter } from 'events';"],
    ["export { readFile } from 'node:fs';"],
    ["import { connect } from '@sheavly/client/client/client.helper';"],
    ["import { Client } from '@sheavly/client';"],
  ])('refuses %s', (code) => {
    expect(broken(code)).toEqual([IMPORTS]);
  });

  it.each([
    ["const fs = await import('node:fs');", SYNTAX],
    ["const react = await import('react');", SYNTAX],
    ["const fs = require('fs');", SYNTAX],
    ["const load = require; load('fs');", SYNTAX],
    ["process.getBuiltinModule('node:fs');", PROPERTIES],
    ["process['getBuiltinModule']('node:fs');", PROPERTIES],
    ["globalThis.process.getBuiltinModule('fs');", SYNTAX],
    ["globalThis['process']['getBuiltinModule']('fs');", SYNTAX],
    ["const host = globalThis.process; host.getBuiltinModule('fs');", SYNTAX],
    ["globalThis.require('fs');", SYNTAX],
    ["globalThis['require']('fs');", SYNTAX],
    ["import { readFileSync } from '../testing/files.fake.js';", IMPORTS],
    ["import { readFileSync } from './files.fake';", IMPORTS],
    ["import { helper } from '../testing/helper.js';", IMPORTS],
  ])('refuses the way round the static imports: %s', (code, rule) => {
    expect(broken(code)).toEqual([rule]);
  });

  it.each([
    "import { z } from 'zod';",
    "import { viewText } from '@sheavly/protocol/view/view-text.utils';",
    "import { ui } from '@sheavly/ui/builders/builders.utils';",
    "import { events } from './events/events.utils.js';",
    "import { path } from '../path/path.utils.js';",
    "import { reacts } from './react/react.utils.js';",
    "import { inkjs } from 'inkjs';",
    "import { reactive } from 'reactive-lib';",
    "import { fsEvents } from 'fsevents';",
    "import { nodemailer } from 'nodemailer';",
    "import { describe } from 'vitest';",
    'const options = { require: true }; options.require;',
    'process.env.NODE_ENV;',
  ])('accepts what runs in any UI: %s', (code) => {
    expect(broken(code)).toEqual([]);
  });

  it('names the port to take instead, in every refusal', () => {
    const [message] = messagesFor({
      rules: frameworkAgnosticConfinement.rules,
      code: "import { Box } from 'ink';",
      filename: 'runtime.js',
    });

    expect(message.message).toContain('port an app wires');
  });
});

describe('the confinement in the ui-runtime package', () => {
  it('holds, with its own options, for every source file of the package', async () => {
    await expectConfinedSources({ root: UI_RUNTIME, linter: eslint, atLeast: 15 });
  });

  it('excepts test files and fakes only, not any file in a folder named testing', () => {
    expect(frameworkAgnosticConfinement.ignores).toEqual([
      'src/**/__tests__/**',
      'src/**/*.test.{ts,tsx,js,mjs}',
      'src/**/*.fake.{ts,tsx,js,mjs}',
    ]);
  });

  it('holds a source file in a testing folder that is not a fake', async () => {
    expect(await resolvedFor('src/testing/helper.utils.ts')).toEqual({
      [IMPORTS]: frameworkAgnosticConfinement.rules[IMPORTS].slice(1),
      [PROPERTIES]: frameworkAgnosticConfinement.rules[PROPERTIES].slice(1),
      [SYNTAX]: frameworkAgnosticConfinement.rules[SYNTAX].slice(1),
    });
  });

  it('is off for its tests and fakes, which read a fixture file and use the test runner', async () => {
    for (const file of [
      'src/testing/__tests__/conformance-fixtures.test.ts',
      'src/runtime/__tests__/runtime.helper.test.ts',
      'src/testing/conformance-run.fake.ts',
    ]) {
      expect(await resolvedFor(file), file).toEqual({
        [IMPORTS]: 'off',
        [PROPERTIES]: expect.anything(),
        [SYNTAX]: 'off',
      });
    }
  });

  it.each([
    "import { Box } from 'ink';",
    "import { render } from 'react-dom';",
    "import React from 'react';",
    "import { readFileSync } from 'node:fs';",
    "import type { Stats } from 'node:fs';",
    "import { connect } from '@sheavly/client/client/client.helper';",
    "export const load = () => import('node:fs');",
  ])('reports %s as a source file of the package, through its real config', async (code) => {
    const messages = await lintAsSource(`${code}\n`);

    expect(messages.length).toBeGreaterThan(0);
  });

  it('reports nothing for an import of the protocol, the ui package and a sibling module', async () => {
    const code = [
      "import { viewText } from '@sheavly/protocol/view/view-text.utils';",
      "import { ui } from '@sheavly/ui/builders/builders.utils';",
      "import { resolve } from '../resolve/resolve.utils.js';",
      'export const used = [viewText, ui, resolve];',
      '',
    ].join('\n');

    expect(await lintAsSource(code)).toEqual([]);
  });
});

// `@sheavly/ui` normalises a message in the web UI's presenters, so a browser bundles it: a
// `node:` import in its source (the markdown memo once hashed with `node:crypto`) throws there.
describe('the confinement in the ui package', () => {
  const UI = path.resolve(import.meta.dirname, '../../../ui');
  const uiEslint = new ESLint({ cwd: UI });

  it('holds, with its own options, for every source file of the package', async () => {
    await expectConfinedSources({ root: UI, linter: uiEslint, atLeast: 30 });
  });

  it.each([
    "import { createHash } from 'node:crypto';",
    "import { createHash } from 'crypto';",
    "import { readFileSync } from 'node:fs';",
    "export const load = () => import('node:crypto');",
    "const crypto = process.getBuiltinModule('node:crypto');",
  ])('reports %s as a source file of the package, through its real config', async (code) => {
    const [result] = await uiEslint.lintText(`${code}\n`, {
      filePath: path.join(UI, 'src/normalise/normalise-markdown-memo.utils.ts'),
    });

    expect(result.messages.filter((message) => CONFINED.includes(message.ruleId))).not.toEqual([]);
  });

  it('lets its tests and fakes use Node, which a browser never loads', async () => {
    for (const file of [
      'src/normalise/__tests__/normalise-golden.test.ts',
      'src/testing/outside-consumer.fake.ts',
    ]) {
      expect(
        await resolvedRules({ eslint: uiEslint, cwd: UI, file, ruleNames: [IMPORTS] }),
        file,
      ).toEqual({
        [IMPORTS]: 'off',
      });
    }
  });
});
