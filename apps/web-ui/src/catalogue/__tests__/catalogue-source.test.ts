import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

type Source = { path: string; folder: 'catalogue' | 'images'; code: string };

const catalogueDir = fileURLToPath(new URL('..', import.meta.url));
const imagesDir = fileURLToPath(new URL('../../images', import.meta.url));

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
];
const codeSources = sources.filter(({ path }) => !path.endsWith('.css'));

/** The files of `sources` whose code holds something `pattern` matches. */
const filesWith = (pattern: RegExp) =>
  codeSources.filter(({ code }) => pattern.test(code)).map(({ path }) => path);

describe('the catalogue draws with classes and data attributes, and reaches for nothing', () => {
  it('reads at least the files of the catalogue and of the images, or it proves nothing', () => {
    expect(sources.filter(({ folder }) => folder === 'catalogue').length).toBeGreaterThan(40);
    expect(sources.filter(({ folder }) => folder === 'images').length).toBeGreaterThan(4);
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
  ])('finds no file of the catalogue or the images with %s', (_name, pattern) => {
    expect(filesWith(pattern)).toEqual([]);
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
  'collapsible-section': 'the disclosure of a section that folds',
  'field-control': 'the control of a form field',
  'form-field': 'a form field with its label and messages',
  'inline-runs': 'the inline text of text, kv, headings and captions',
  'link-target': 'the anchor a link and a run of text share',
  'log-view': 'the block of lines a log draws',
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

  it('registers the 16 core components, one file each', () => {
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
