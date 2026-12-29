import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

type Source = {
  path: string;
  folder: 'catalogue' | 'images' | 'views' | 'ports';
  code: string;
};

const catalogueDir = fileURLToPath(new URL('..', import.meta.url));
const imagesDir = fileURLToPath(new URL('../../images', import.meta.url));
const viewsDir = fileURLToPath(new URL('../../views', import.meta.url));
const portsDir = fileURLToPath(new URL('../../ports', import.meta.url));
const srcDir = fileURLToPath(new URL('../..', import.meta.url));

/** The code of a file with its comments taken out: prose may say any word, and only code runs. */
function withoutComments(text: string): string {
  return text.replaceAll(/\/\*[\s\S]*?\*\//gu, '').replaceAll(/(?<!:)\/\/.*$/gmu, '');
}

/** Every source file of a folder that is not a test, with its code. */
function sourcesOf(params: { dir: string; folder: Source['folder'] }): Source[] {
  const { dir, folder } = params;

  return readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((name) => /\.(?:tsx?|css)$/u.test(name) && !/(?:^|[\\/])__tests__[\\/]/u.test(name))
    .map((name) => ({
      path: `src/${folder}/${name}`,
      folder,
      code: withoutComments(readFileSync(join(dir, name), 'utf8')),
    }));
}

const sources = [
  ...sourcesOf({ dir: catalogueDir, folder: 'catalogue' }),
  ...sourcesOf({ dir: imagesDir, folder: 'images' }),
  ...sourcesOf({ dir: viewsDir, folder: 'views' }),
  ...sourcesOf({ dir: portsDir, folder: 'ports' }),
];

/** The code of every file of the app that is neither a test nor a fake, by its path under `src/`. */
const appCode = readdirSync(srcDir, { recursive: true, encoding: 'utf8' })
  .filter(
    (name) =>
      /\.tsx?$/u.test(name) &&
      !/(?:^|[\\/])(?:__tests__|testing)[\\/]/u.test(name) &&
      !/\.(?:test|fake)\./u.test(name),
  )
  .map((name) => ({
    path: `src/${name}`,
    code: withoutComments(readFileSync(join(srcDir, name), 'utf8')),
  }));
const codeSources = sources.filter(({ path }) => !path.endsWith('.css'));

/** The files of `sources` whose code holds something `pattern` matches. */
const filesWith = (pattern: RegExp) =>
  codeSources.filter(({ code }) => pattern.test(code)).map(({ path }) => path);

/**
 * Ways to reach the network or to load code that no file of the catalogue, images, views or ports
 * may use, each with a line that evades the plain `fetch(` scan and must be caught. The ports call
 * the client and the client does the fetching, so the page's own folders hold none of these.
 */
const REACHES: [name: string, pattern: RegExp, evasion: string][] = [
  ['an aliased fetch on an object', /\.fetch\b/u, 'const go = window.fetch; go(url);'],
  [
    'a global object held in a name',
    /\bglobalThis\b/u,
    "const g = globalThis; g['fe' + 'tch'](u);",
  ],
  ['a dynamic import', /\bimport\s*\(/u, "const m = await import('./other.js');"],
  ['a Request made by hand', /new\s+Request\b/u, 'const r = new Request(url);'],
  ['XMLHttpRequest', /\bXMLHttpRequest\b/u, 'const x = new XMLHttpRequest();'],
  ['sendBeacon', /\bsendBeacon\b/u, "navigator['sendBeacon'](url, data);"],
  ['a WebSocket', /\bWebSocket\b/u, 'const s = new WebSocket(url);'],
  ['an EventSource', /\bEventSource\b/u, 'const s = new EventSource(url);'],
  ['an Image made by script', /new\s+Image\b/u, 'new Image().src = url;'],
  ['window.open', /window\s*\.\s*open\s*\(/u, 'window.open(url);'],
  ['createRoot, which only the page entry calls', /\bcreateRoot\b/u, 'createRoot(el).render(a);'],
];
/** Mounting that hydrates what a server drew: the page is never hydrated, so no file of `src` may. */
const HYDRATES = /\bhydrateRoot\b/u;

/**
 * This scan reads the source of the page's own folders with comments taken out, so it is a review
 * aid and not a proof. It cannot see a name built at run time (`globalThis['fe' + 'tch']` is caught
 * only by the word `globalThis`), a call made through a library the page imports, code in another
 * folder, or a string that holds code; the page's Content-Security-Policy (`connect-src 'self'`,
 * no `unsafe-eval`) is what refuses those in the browser.
 */
describe('the catalogue, the views and the ports draw with classes and reach for nothing', () => {
  it.each(REACHES)('flags %s, which a plain fetch scan would miss', (_name, pattern, evasion) => {
    expect(pattern.test(evasion)).toBe(true);
  });

  it.each(REACHES)(
    'finds %s in no file of the catalogue, images, views or ports',
    (_name, pattern) => {
      expect(filesWith(pattern)).toEqual([]);
    },
  );

  it('flags hydrateRoot, and finds it in no file of the app', () => {
    expect(
      HYDRATES.test("hydrateRoot(el, <App />); import { hydrateRoot } from 'react-dom/client';"),
    ).toBe(true);
    expect(appCode.filter(({ code }) => HYDRATES.test(code)).map(({ path }) => path)).toEqual([]);
  });

  it('reads at least the files of each folder, or it proves nothing', () => {
    const count = (folder: Source['folder']) =>
      sources.filter((source) => source.folder === folder).length;

    expect(count('catalogue')).toBeGreaterThan(40);
    expect(count('images')).toBeGreaterThan(4);
    expect(count('views')).toBeGreaterThan(6);
    expect(count('ports')).toBeGreaterThan(5);
    expect(appCode.length).toBeGreaterThan(80);
  });

  it.each([
    ['a call of fetch', /\bfetch\s*\(/u],
    ['a style attribute in markup', /(?<![\w-])style=/u],
    ['a style prop given as an object', /(?<![\w.-])style\s*:\s*[{(]/u],
    ['a write to an element’s style', /\.style\s*(?:\.|\[|=(?!=))|setAttribute\(\s*['"`]style/u],
    [
      'a style made by script',
      /cssText|adoptedStyleSheets|new\s+CSSStyleSheet|createElement\(\s*['"`]style/u,
    ],
    ['dangerouslySetInnerHTML', /dangerouslySetInnerHTML/u],
    [
      'innerHTML, outerHTML or insertAdjacentHTML',
      /\b(?:innerHTML|outerHTML|insertAdjacentHTML)\b/u,
    ],
    ['document.write', /document\s*\.\s*write/u],
    ['eval or a Function made from a string', /\beval\s*\(|new\s+Function\s*\(/u],
    ['web storage or a cookie', /\b(?:localStorage|sessionStorage)\b|document\s*\.\s*cookie/u],
    ['an import of the tests’ own folder', /from\s+['"][^'"]*\/testing\//u],
  ])('finds no file of the catalogue, images, views or ports with %s', (_name, pattern) => {
    expect(filesWith(pattern)).toEqual([]);
  });

  it('makes a runtime in one place only, createWebRuntime, which announces what the page draws', () => {
    const makers = appCode
      .filter(({ code }) => /\bcreateUiRuntime\s*\(/u.test(code))
      .map(({ path }) => path);

    expect(makers).toEqual(['src/views/create-web-runtime.helper.ts']);
  });

  it('makes and revokes object URLs only in the images folder', () => {
    const files = filesWith(/\b(?:createObjectURL|revokeObjectURL)\b/u);

    expect(files.length).toBeGreaterThan(0);
    expect(files.filter((path) => !path.startsWith('src/images/'))).toEqual([]);
  });

  it('gives the stylesheet no url(), import or font to load', () => {
    const css = sources.filter(({ path }) => path.endsWith('.css'));

    expect(css.length).toBeGreaterThan(0);
    expect(css.filter(({ code }) => /url\s*\(|@import|@font-face/iu.test(code))).toEqual([]);
  });
});

/**
 * The components that are parts of others and not entries of the catalogue, and what each is part
 * of. Every other `*.component.tsx` of the catalogue must be one of the 16 in `webCatalogue`.
 */
const INTERNAL_PIECES: Record<string, string> = {
  'action-error': 'the alert every component that sends draws',
  'bound-log': 'the log that follows a node',
  'capture-indicator': 'the notice of a media component that says whether the keyboard is captured',
  'collapsible-section': 'the disclosure of a section that folds',
  'field-control': 'the control of a form field',
  'form-field': 'a form field with its label and messages',
  'inline-runs': 'the inline text of text, kv, headings and captions',
  'link-target': 'the anchor a link and a run of text share',
  'live-media':
    'the live view of a media component the runtime mounted, with its input and capture',
  'log-view': 'the block of lines a log draws',
  'media-picture': 'the live frame, the poster or the room for one, of a media component',
  'media-still': 'a media component that cannot be live, drawn as a UI without media draws it',
  'option-control': 'a radio or checkbox of a choice or a multiselect',
  'section-shell': 'what every section draws',
  'table-cell': 'a cell of a table',
  'table-grid': 'the grid of a table',
  'table-heading': 'a column heading of a table',
  'table-pager': 'the page buttons of a table',
  'table-row': 'a row of a table',
  'view-frame': 'the frame the page gives every view, not a component of a view',
};

describe('every component of the catalogue is one of the 16 or a named part of one', () => {
  const componentFiles = sources
    .filter(({ path }) => path.startsWith('src/catalogue/') && path.endsWith('.component.tsx'))
    .map(({ path }) => path.replace('src/catalogue/', '').replace('.component.tsx', ''));
  const registry = readFileSync(join(catalogueDir, 'web-catalogue.utils.ts'), 'utf8');
  const registered = componentFiles.filter((name) => registry.includes(`'./${name}.component.js'`));

  it('registers the 16 core components and the one extended component the page draws, one file each', () => {
    expect(registered.sort()).toEqual([
      'button',
      'choice',
      'code',
      'confirm',
      'divider',
      'form',
      'image',
      'kv',
      'link',
      'list',
      'log',
      'media',
      'progress',
      'section',
      'stack',
      'table',
      'text',
    ]);
  });

  it('names every other component file as a part of one, and no part that is gone', () => {
    const others = componentFiles.filter((name) => !registered.includes(name)).sort();

    expect(others).toEqual(Object.keys(INTERNAL_PIECES).sort());
  });

  it('has no part that nothing uses, but the frame, which the page gives the runtime', () => {
    const parts = Object.keys(INTERNAL_PIECES).filter((name) => name !== 'view-frame');
    const unused = parts.filter((name) => {
      const importer = `'./${name}.component.js'`;

      return !codeSources.some(
        ({ path, code }) => !path.endsWith(`/${name}.component.tsx`) && code.includes(importer),
      );
    });

    expect(unused).toEqual([]);
  });
});
