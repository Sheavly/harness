import path from 'node:path';
import { ESLint } from 'eslint';
import { beforeAll, describe, expect, it } from 'vitest';

const APP = path.resolve(import.meta.dirname, '..', '..');
const HTML = 'harness/no-web-html-injection';
const DYNAMIC = 'harness/no-web-dynamic-code';
const STORAGE = 'harness/no-web-storage';
const TESTING = 'harness/no-web-testing-import';
const RULES = [HTML, DYNAMIC, STORAGE, TESTING];

// The real config of this app, as `npm run lint` reads it: the block that holds the source to
// the four rules is in it, for the gateway and for the page, and the tests and fakes are out of it.
const eslint = new ESLint({ cwd: APP });

/** The source files of the app, one of each kind: the gateway, the page, its entry and its helpers. */
const SOURCE_FILES = [
  'src/gateway/gateway.service.ts',
  'src/gateway/start-gateway.helper.ts',
  'src/proxy/proxy.helper.ts',
  'src/shell/app.component.tsx',
  'src/shell/main.ts',
  'src/shell/zod-jitless.helper.ts',
  'src/shell/launch-capture.helper.ts',
  // A file of `testing/` that is not a fake is source: production can import it.
  'src/testing/backend-token.constants.ts',
  'src/testing/testing.types.ts',
  // A name with more dotted segments after `.fake` or `.test` is not a fake or a test.
  'src/shell/y.fake.helper.ts',
  'src/shell/x.test.helper.ts',
];
/** Tests and fakes, by name: a jsdom test reads what the page drew, so they are not held to the rules. */
const EXEMPT_FILES = [
  'src/shell/__tests__/app.component.test.tsx',
  'src/gateway/__tests__/gateway-streaming.test.ts',
  'src/testing/built-page.fake.ts',
  'src/testing/gateway-fixture.fake.ts',
];

/** What each rule is for the file, as the config resolves it: its level, 2 for an error. */
async function levelsFor(file: string): Promise<(number | string | undefined)[]> {
  const config: unknown = await eslint.calculateConfigForFile(path.join(APP, file));
  const { rules } = config as { rules: Record<string, unknown[] | undefined> };

  return RULES.map((rule) => rules[rule]?.[0] as number | string | undefined);
}

/** The reports of the three rules for `code` written as `file`, which exists, for the typed lint. */
async function reports(params: { code: string; file: string }) {
  const [result] = await eslint.lintText(params.code, { filePath: path.join(APP, params.file) });

  return (result?.messages ?? []).filter(({ ruleId }) => RULES.includes(ruleId ?? ''));
}

// The typed lint program is built once, here, so no test's limit pays for it.
beforeAll(() => reports({ code: '', file: 'src/shell/main.ts' }), 180_000);

describe('the web UI source and the lint rules that confine it', () => {
  it('is checked with all four rules as errors, in the gateway, the page, its helpers and testing/', async () => {
    for (const file of SOURCE_FILES) {
      expect(await levelsFor(file), file).toEqual([2, 2, 2, 2]);
    }
  });

  it('leaves its tests and fakes out of them', async () => {
    for (const file of EXEMPT_FILES) {
      for (const level of await levelsFor(file)) {
        expect([0, undefined], file).toContain(level);
      }
    }
  });

  it.each([
    { code: 'export const a = el.innerHTML;\n', rule: HTML },
    { code: "export const a = el['outerHTML'];\n", rule: HTML },
    { code: 'document.write(x);\n', rule: HTML },
    { code: 'export const a = eval(x);\n', rule: DYNAMIC },
    { code: "export const a = new Function('return 1');\n", rule: DYNAMIC },
    { code: "setTimeout('work()', 1);\n", rule: DYNAMIC },
    { code: 'export const a = localStorage;\n', rule: STORAGE },
    { code: "export const a = window['sessionStorage'];\n", rule: STORAGE },
  ])('refuses $code in the gateway and in the page, and names $rule', async ({ code, rule }) => {
    for (const file of ['src/gateway/gateway.service.ts', 'src/shell/main.ts']) {
      const found = await reports({ code, file });

      expect(
        found.map(({ ruleId }) => ruleId),
        file,
      ).toEqual([rule]);
    }
  });

  it('refuses a JSX attribute that sets markup, in the page', async () => {
    const found = await reports({
      code: 'export const a = <div dangerouslySetInnerHTML={{ __html: x }} />;\n',
      file: 'src/shell/app.component.tsx',
    });

    expect(found.map(({ ruleId }) => ruleId)).toEqual([HTML]);
    expect(found[0]?.message).toContain('React');
  });

  it('refuses a sink in a helper of testing/ that is not a fake, since production can import it', async () => {
    const found = await reports({
      code: 'export const a = el.innerHTML;\n',
      file: 'src/testing/backend-token.constants.ts',
    });

    expect(found.map(({ ruleId }) => ruleId)).toEqual([HTML]);
  });

  it('refuses production code that imports a helper of testing/ or a fake, and not a test or a fake', async () => {
    const code = "import { x } from '../testing/backend-token.constants.js';\nvoid x;\n";
    const fake = "import { y } from './gateway-fixture.fake.js';\nvoid y;\n";
    const dotted = "import { z } from './y.fake.helper.js';\nvoid z;\n";
    const dynamic = 'export const load = () => import(`./x.test.helper.js`);\n';

    for (const file of ['src/gateway/gateway.service.ts', 'src/shell/main.ts']) {
      for (const text of [code, fake, dotted, dynamic]) {
        const found = await reports({ code: text, file });

        expect(
          found.map(({ ruleId }) => ruleId),
          file,
        ).toEqual([TESTING]);
      }
    }

    for (const file of EXEMPT_FILES) {
      expect(await reports({ code: code + fake, file }), file).toEqual([]);
    }
  });

  it('does not refuse the same code in a test or a fake', async () => {
    const code = 'export const a = el.innerHTML;\nexport const b = localStorage;\n';

    for (const file of EXEMPT_FILES) {
      expect(await reports({ code, file }), file).toEqual([]);
    }
  });
});

/** Source of the folders that draw and wire the views: the catalogue, the images, the views and the ports. */
const VIEW_SOURCE_FILES = [
  'src/catalogue/button.component.tsx',
  'src/catalogue/web-catalogue.utils.ts',
  'src/images/checked-image.helper.ts',
  'src/images/image-check.utils.ts',
  'src/views/conversation-views.component.tsx',
  'src/views/create-web-runtime.helper.ts',
  'src/ports/view-feed.helper.ts',
  'src/ports/action-port.helper.ts',
];
/** A test or a fake in each of those folders, by name, and a fake of `testing/` that uses them. */
const VIEW_EXEMPT_FILES = [
  'src/catalogue/__tests__/button-component.test.ts',
  'src/images/__tests__/image-check.utils.test.ts',
  'src/views/__tests__/conversation-views.test.ts',
  'src/ports/__tests__/view-feed.helper.test.ts',
  'src/testing/use-conversation-page.fake.ts',
];
/** What no file of those folders may hold, with the rule that says so. */
const SINKS = [
  { code: 'export const a = el.innerHTML;\n', rule: HTML },
  { code: "export const a = el['outerHTML'];\n", rule: HTML },
  { code: 'export const a = eval(x);\n', rule: DYNAMIC },
  { code: 'export const a = localStorage;\n', rule: STORAGE },
  { code: "import { x } from '../testing/backend-token.constants.js';\nvoid x;\n", rule: TESTING },
];
const JSX_SINK = 'export const a = <div dangerouslySetInnerHTML={{ __html: x }} />;\n';

describe('the catalogue, the images, the views and the ports are held to the same four rules', () => {
  it('is checked with all four rules as errors, and its tests and fakes are not', async () => {
    for (const file of VIEW_SOURCE_FILES) expect(await levelsFor(file), file).toEqual([2, 2, 2, 2]);

    for (const file of VIEW_EXEMPT_FILES) {
      for (const level of await levelsFor(file)) expect([0, undefined], file).toContain(level);
    }
  });

  it.each(SINKS)(
    'refuses $code in every folder, with its own path, and names $rule',
    async ({ code, rule }) => {
      for (const file of VIEW_SOURCE_FILES) {
        const found = await reports({ code, file });

        expect(
          found.map(({ ruleId }) => ruleId),
          file,
        ).toEqual([rule]);
      }
    },
  );

  it('refuses a JSX attribute that sets markup in a component of the catalogue and of the views', async () => {
    for (const file of VIEW_SOURCE_FILES.filter((name) => name.endsWith('.tsx'))) {
      const found = await reports({ code: JSX_SINK, file });

      expect(
        found.map(({ ruleId }) => ruleId),
        file,
      ).toEqual([HTML]);
    }
  });

  it('exempts the same code in a test or a fake of those folders', async () => {
    const code = SINKS.map((sink) => sink.code).join('');

    for (const file of VIEW_EXEMPT_FILES) {
      expect(await reports({ code, file }), file).toEqual([]);
    }
  });
});
