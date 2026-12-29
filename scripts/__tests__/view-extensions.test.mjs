import { afterEach, describe, expect, it } from 'vitest';
import { findViewExtensionProblems } from '../view-extensions.utils.mjs';
import { createTempRepo, removeTempRepos, REPO_ROOT } from './temp-repo.utils.mjs';

afterEach(removeTempRepos);

const uiApp = (name) => ({
  [`apps/${name}/package.json`]: JSON.stringify({ dependencies: { '@sheavly/ui-react': '^0' } }),
});
const FILES = {
  'extensions/web-search/package.json': JSON.stringify({ name: '@sheavly/web-search' }),
  'extensions/web-search/sheavly.json': JSON.stringify({ name: 'search' }),
  'extensions/pdf/package.json': JSON.stringify({ name: '@sheavly/pdf' }),
  ...uiApp('screen'),
  'apps/screen/src/catalogue/catalogue.constants.ts': 'export const A = 1;\n',
  ...uiApp('legacy'),
  'apps/legacy/src/views/old.ts': "const a = 'pdf';\n",
  'apps/launcher/package.json': JSON.stringify({ dependencies: { '@sheavly/host': '^0' } }),
};

const problems = (files) => findViewExtensionProblems(createTempRepo({ ...FILES, ...files }));

describe('no extension in view code', () => {
  it('fails a view that names an extension, with its file, line and extension', () => {
    const view = "const a = 1;\nplace({ by: 'extension', extension: 'search' });\n";

    expect(problems({ 'apps/screen/src/views/panel.ts': view })).toEqual([
      expect.stringMatching(
        /^apps\/screen\/src\/views\/panel\.ts:2: names the extension "web-search"/,
      ),
    ]);
  });

  it("fails on an extension's folder name and on imports of its package", () => {
    const view = 'import { x } from \'@sheavly/pdf/reader\';\nconst y = "web-search";\n';

    expect(problems({ 'apps/screen/src/chat/view.tsx': view })).toEqual([
      expect.stringContaining('apps/screen/src/chat/view.tsx:1: names the extension "pdf"'),
      expect.stringContaining('apps/screen/src/chat/view.tsx:2: names the extension "web-search"'),
    ]);
  });

  it('passes a word that only contains a name, comments, tests, fakes, a launcher and an app with no catalogue', () => {
    expect(
      problems({
        'apps/screen/src/views/ok.ts':
          "// 'pdf' in a comment\nconst t = 'pdf viewer'; const u = 'search-box';\n",
        'apps/screen/src/views/__tests__/ok.test.ts': "const a = 'pdf';\n",
        'apps/screen/src/views/page.fake.ts': "const a = 'pdf';\n",
        'apps/screen/src/testing/page.fake.ts': "const a = 'pdf';\n",
        'apps/launcher/src/compose.ts': "import '@sheavly/pdf';\n",
      }),
    ).toEqual([]);
  });

  it('scans a file of a testing folder that is not a fake, as shipped code could import it', () => {
    expect(
      problems({ 'apps/screen/src/testing/page.constants.ts': "export const a = 'pdf';\n" }),
    ).toEqual([expect.stringContaining('apps/screen/src/testing/page.constants.ts:1: names')]);
  });

  it('holds for the real apps: their view code names no extension', () => {
    expect(findViewExtensionProblems(REPO_ROOT)).toEqual([]);
  });
});
