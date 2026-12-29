import path from 'node:path';
import { ESLint } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';
import { harnessPlugin } from '../plugin.js';
import { DOCUMENT_KEYS_FILE, webUiConfinement } from '../web-ui-confinement.js';

const APP = path.resolve(import.meta.dirname, '../../../../apps/web-ui');
const HTML = 'harness/no-web-html-injection';
const DYNAMIC = 'harness/no-web-dynamic-code';
const STORAGE = 'harness/no-web-storage';
const TESTING = 'harness/no-web-testing-import';
const KEYS = 'harness/no-web-document-keys';
const RULES = [HTML, DYNAMIC, STORAGE, TESTING, KEYS];

// The block on its own, on the real folder of the app, with the parser its source needs: what the
// app's config adds, nothing else, so a snippet is told apart by where its file is.
const eslint = new ESLint({
  cwd: APP,
  overrideConfigFile: true,
  overrideConfig: [
    {
      files: ['**/*.{ts,tsx,js,mjs}'],
      plugins: { harness: harnessPlugin },
      languageOptions: {
        parser: tseslint.parser,
        parserOptions: { ecmaFeatures: { jsx: true } },
      },
    },
    ...webUiConfinement,
  ],
});

/** The reports of the three rules for `code` written as `file`, a path inside the app. */
async function reports(params) {
  const { code, file } = params;
  const [result] = await eslint.lintText(code, { filePath: path.join(APP, file) });

  return result.messages.filter(({ ruleId }) => RULES.includes(ruleId));
}

/** The reports of the three rules in one linted file, each as `file:line rule`. */
function describeReports(result) {
  const lines = [];

  for (const { ruleId, line } of result.messages) {
    if (RULES.includes(ruleId)) {
      lines.push(`${path.relative(APP, result.filePath)}:${String(line)} ${ruleId}`);
    }
  }

  return lines;
}

/** One snippet for each thing the rules forbid, with the rule and what its message tells to do. */
const SINKS = [
  { code: 'el.innerHTML = x;', rule: HTML, hint: 'React' },
  { code: 'el.outerHTML = x;', rule: HTML, hint: 'React' },
  { code: "el.insertAdjacentHTML('beforeend', x);", rule: HTML, hint: 'React' },
  { code: 'el.setHTMLUnsafe(x);', rule: HTML, hint: 'React' },
  { code: 'Document.parseHTMLUnsafe(x);', rule: HTML, hint: 'React' },
  { code: 'range.createContextualFragment(x);', rule: HTML, hint: 'React' },
  {
    code: 'const { innerHTML } = el;\nexport const html = innerHTML;\n',
    rule: HTML,
    hint: 'React',
  },
  { code: "export const html = el['innerHTML'];\n", rule: HTML, hint: 'React' },
  { code: 'export const html = el?.innerHTML;\n', rule: HTML, hint: 'React' },
  { code: 'document.write(x);', rule: HTML, hint: 'document.write' },
  { code: 'document.writeln(x);', rule: HTML, hint: 'document.write' },
  {
    code: 'export const a = <div dangerouslySetInnerHTML={{ __html: x }} />;\n',
    rule: HTML,
    hint: 'React',
  },
  { code: 'export const a = <iframe srcDoc={x} />;\n', rule: HTML, hint: 'React' },
  { code: "export const a = <iframe srcdoc='<b>x</b>' />;\n", rule: HTML, hint: 'React' },
  { code: 'eval(x);', rule: DYNAMIC, hint: 'run code from a string' },
  { code: 'globalThis.eval(x);', rule: DYNAMIC, hint: 'run code from a string' },
  { code: "new Function('return 1');", rule: DYNAMIC, hint: 'build a function from a string' },
  { code: "setTimeout('work()', 1);", rule: DYNAMIC, hint: 'a string' },
  { code: "setInterval('work()', 1);", rule: DYNAMIC, hint: 'a string' },
  { code: "document.createElement('script');", rule: DYNAMIC, hint: 'script' },
  { code: 'localStorage.setItem(k, v);', rule: STORAGE, hint: 'localStorage' },
  { code: 'sessionStorage.getItem(k);', rule: STORAGE, hint: 'sessionStorage' },
  { code: 'window.localStorage.clear();', rule: STORAGE, hint: 'HttpOnly' },
  { code: "globalThis['sessionStorage'];", rule: STORAGE, hint: 'HttpOnly' },
  { code: "document.addEventListener('keydown', onKey);", rule: KEYS, hint: 'media component' },
  { code: "window.addEventListener('keyup', onKey, true);", rule: KEYS, hint: 'media component' },
  { code: 'document.body.onkeypress = onKey;', rule: KEYS, hint: 'media component' },
  { code: 'document.addEventListener(type, onKey);', rule: KEYS, hint: 'event name' },
];

/** Where the app's source is: the gateway, the page's components and its entry. */
const SOURCE_FILES = [
  'src/gateway/gateway.service.ts',
  'src/proxy/proxy.helper.ts',
  'src/shell/app.component.tsx',
  'src/shell/main.ts',
  'src/shell/launch-capture.helper.ts',
];
/** Where it is not: the tests and fakes, which read what a jsdom page drew. */
const EXEMPT_FILES = [
  'src/shell/__tests__/app.component.test.tsx',
  'src/gateway/__tests__/gateway-streaming.test.ts',
  'src/shell/server-status.test.tsx',
  'src/testing/built-page.fake.ts',
  'src/testing/dev-server.fake.ts',
  'src/gateway/thing.fake.ts',
  'src/gateway/thing.fake.tsx',
  'src/shell/server-status.test.ts',
  'src/shell/__tests__/helpers/anything.ts',
  'src/shell/a.b.fake.ts',
];
/**
 * What is not exempt: it is source, and production can import it. A file of a `testing/` folder
 * that is not a fake, and a name with more dotted segments after `.fake` or `.test`
 * (`y.fake.helper.ts`), which is linted like production.
 */
const TESTING_SOURCE_FILES = [
  'src/testing/x.helper.ts',
  'src/testing/x.constants.ts',
  'src/testing/x.types.ts',
  'src/testing/deep/y.utils.ts',
  'src/testing/x.d.ts',
  'src/shell/y.fake.helper.ts',
  'src/shell/z.fake.utils.ts',
  'src/shell/x.test.helper.ts',
  'src/shell/x.test.utils.tsx',
  'src/gateway/thing.fake.service.ts',
  'src/shell/y.fake.d.ts',
];

describe('the web UI confinement', () => {
  it('is five rules of the plugin, on for the source of the app and off in its tests and fakes, and for one file', () => {
    const [block, exception] = webUiConfinement;

    expect(webUiConfinement).toHaveLength(2);
    expect(exception).toEqual({ files: [DOCUMENT_KEYS_FILE], rules: { [KEYS]: 'off' } });
    expect(DOCUMENT_KEYS_FILE).toBe('src/catalogue/captured-keys.helper.ts');
    expect(block.files).toEqual(['src/**/*.{ts,tsx,js,mjs}']);
    // By what a file is called, never by the folder it is in.
    expect(block.ignores).toEqual([
      'src/**/__tests__/**',
      'src/**/*.test.{ts,tsx}',
      'src/**/*.fake.{ts,tsx}',
    ]);
    expect(block.rules).toEqual({
      [HTML]: 'error',
      [DYNAMIC]: 'error',
      [STORAGE]: 'error',
      [TESTING]: 'error',
      [KEYS]: 'error',
    });

    for (const rule of RULES) {
      expect(harnessPlugin.rules[rule.replace('harness/', '')], rule).toBeDefined();
    }
  });

  it.each(SINKS)(
    'refuses $code in every source file, with the rule and what to do instead',
    async ({ code, rule, hint }) => {
      // A snippet with JSX only parses in a `.tsx` file.
      const files = code.includes('<')
        ? SOURCE_FILES.filter((file) => file.endsWith('.tsx'))
        : SOURCE_FILES;

      for (const file of files) {
        const found = await reports({ code, file });

        expect(found, `${file} ${code}`).toHaveLength(1);
        expect(found[0].ruleId).toBe(rule);
        expect(found[0].message).toContain(hint);
      }
    },
  );

  it.each(SINKS)('leaves $code to the tests and the fakes', async ({ code }) => {
    for (const file of EXEMPT_FILES) {
      expect(await reports({ code, file }), `${file} ${code}`).toEqual([]);
    }
  });

  it('holds a file of a testing folder that is not a fake to the rules: it is source', async () => {
    const code = "export const a = el.innerHTML;\nexport const b = eval('1');\n";

    for (const file of TESTING_SOURCE_FILES) {
      const found = await reports({ code, file });

      expect(found.map(({ ruleId }) => ruleId).sort(), file).toEqual([DYNAMIC, HTML]);
    }
  });

  it('refuses production code that imports from a testing folder or a fake', async () => {
    const lines = [
      "import { x } from '../testing/x.helper.js';\nvoid x;\n",
      "import { x } from './testing/x.fake.js';\nvoid x;\n",
      "import { x } from '../gateway/thing.fake.js';\nvoid x;\n",
      "export { x } from '../testing/x.helper.js';\n",
      "import { x } from './y.fake.helper.js';\nvoid x;\n",
      "import { x } from './x.test.helper.js';\nvoid x;\n",
      "export { x } from './z.fake.utils.js';\n",
      "export * from './x.test.helper';\n",
      "export const load = () => import('./y.fake.helper.js');\n",
      'export const load = () => import(`./x.test.helper.js`);\n',
      'export const load = () => import(`../testing/x.js`);\n',
    ];

    for (const file of [...SOURCE_FILES, ...TESTING_SOURCE_FILES]) {
      for (const code of lines) {
        const found = await reports({ code, file });

        expect(
          found.map(({ ruleId }) => ruleId),
          `${file} ${code}`,
        ).toEqual([TESTING]);
        expect(found[0].message).toContain('test helper');
      }
    }
  });

  it('lets only the media key capture listen for keys on the page, and no file of that name elsewhere', async () => {
    const code = "document.addEventListener('keydown', onKey, true);\ndocument.onkeyup = onKey;\n";

    expect(await reports({ code, file: DOCUMENT_KEYS_FILE })).toEqual([]);

    for (const file of [
      'src/catalogue/media.component.tsx',
      'src/catalogue/live-media.component.tsx',
      'src/views/captured-keys.helper.ts',
      'src/catalogue/captured-keys.helper.tsx',
      'src/catalogue/other/captured-keys.helper.ts',
      'src/shell/main.ts',
      'src/chat/prompt-box.component.tsx',
    ]) {
      const found = await reports({ code, file });

      expect(
        found.map(({ ruleId }) => ruleId),
        file,
      ).toEqual([KEYS, KEYS]);
    }
  });

  it('lets any file listen for keys on an element it owns, and for other events on the page', async () => {
    const code =
      "stage.addEventListener('keydown', onKey);\nwindow.addEventListener('blur', leave);\ndocument.addEventListener('visibilitychange', hide);\n";

    for (const file of SOURCE_FILES.filter((name) => !name.endsWith('.tsx'))) {
      expect(await reports({ code, file }), file).toEqual([]);
    }
  });

  it('lets tests and fakes import a fake and a testing folder', async () => {
    const code =
      "import { x } from '../testing/x.helper.js';\nimport { y } from './y.fake.js';\nvoid [x, y];\n";

    for (const file of EXEMPT_FILES) {
      expect(await reports({ code, file }), file).toEqual([]);
    }
  });

  it('holds none of the current source of the app to a report', async () => {
    const results = await eslint.lintFiles(['src/**/*.{ts,tsx,js,mjs}']);
    const sources = results.filter(
      ({ filePath }) =>
        !filePath.includes('/__tests__/') && !/\.(?:test|fake)\.tsx?$/.test(filePath),
    );
    const found = sources.flatMap(describeReports);

    // A scan that found no source would pass for the wrong reason.
    expect(sources.length).toBeGreaterThan(40);
    expect(found).toEqual([]);
  });
});
