// The guard behind "no extension-specific UI code" (docs/ui-framework.md): an app that draws
// views from the generic catalogue never names an extension. The extensions are read from
// `extensions/*` (folder name, `name` in sheavly.json, package name), the UI apps from their
// package.json (a dependency on ui-runtime or ui-react), so nothing here is a hand-kept list.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const UI_PACKAGES = ['@sheavly/ui-runtime', '@sheavly/ui-react'];
const SOURCE = /\.(?:[cm]?[jt]sx?)$/;
// Test files and fakes may name an extension to drive the app; only shipped code counts. A
// `testing/` folder is not exempt as such: a file in it that is not a `.fake.` module (a type, a
// constant) could be imported by shipped code, so it is scanned.
const EXEMPT = /(?:^|\/)(?:__tests__|node_modules|dist)\/|\.(?:test|fake)\.[^/]+$/;
const STRING_LITERAL = /(['"`])([^'"`\n]*)\1/g;
const COMMENT_LINE = /^\s*(?:\/\/|\/\*|\*)/;

function readJson(file) {
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
}

function subfolders(dir) {
  if (!existsSync(dir)) return [];

  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
}

/** Every extension under `extensions/` as `{ folder, names, packageName }`; names are its folder and manifest name. */
function readExtensions(root) {
  return subfolders(path.join(root, 'extensions')).map((folder) => {
    const dir = path.join(root, 'extensions', folder);
    const manifest = readJson(path.join(dir, 'sheavly.json'));
    const pkg = readJson(path.join(dir, 'package.json'));

    return {
      folder,
      names: new Set([folder, manifest.name].filter(Boolean)),
      packageName: pkg.name,
    };
  });
}

/**
 * The apps that draw views from the generic catalogue: those whose package depends on the UI
 * runtime or React layer and that have a `src/catalogue/` folder. An app joins the guard the day it
 * gets a catalogue, so one still on its own extension-aware rendering is not yet held to it.
 */
function listUiApps(root) {
  return subfolders(path.join(root, 'apps')).filter((app) => {
    const pkg = readJson(path.join(root, 'apps', app, 'package.json'));
    const dependencies = { ...pkg.dependencies, ...pkg.devDependencies };

    return (
      UI_PACKAGES.some((name) => dependencies[name] !== undefined) &&
      existsSync(path.join(root, 'apps', app, 'src', 'catalogue'))
    );
  });
}

function viewFiles(params) {
  const { root, app } = params;
  const src = path.join(root, 'apps', app, 'src');

  if (!existsSync(src)) return [];

  return readdirSync(src, { recursive: true })
    .map((file) => file.split(path.sep).join('/'))
    .filter((file) => SOURCE.test(file) && !EXEMPT.test(`/${file}`))
    .map((file) => `apps/${app}/src/${file}`);
}

/** The extension a string literal's content refers to (its name, or its package), else undefined. */
function extensionOf(params) {
  const { text, extensions } = params;

  return extensions.find(({ names, packageName }) => {
    if (names.has(text)) return true;

    return packageName && (text === packageName || text.startsWith(`${packageName}/`));
  });
}

function lineProblems(params) {
  const { file, line, number, extensions } = params;

  if (COMMENT_LINE.test(line)) return [];

  return [...line.matchAll(STRING_LITERAL)]
    .map(([, , text]) => extensionOf({ text, extensions }))
    .filter(Boolean)
    .map(
      ({ folder }) =>
        `${file}:${number}: names the extension "${folder}". View code draws generic catalogue views only; move the extension-specific part into the extension (docs/ui-framework.md).`,
    );
}

/**
 * Every place the view code of the UI apps in the repo at `root` names an extension, as
 * `file:line: ...` messages. It sees quoted names and `@sheavly/<extension>` imports on code lines;
 * not a name built at run time, nor one inside a template with other text.
 */
export function findViewExtensionProblems(root) {
  const extensions = readExtensions(root);

  return listUiApps(root)
    .flatMap((app) => viewFiles({ root, app }))
    .flatMap((file) =>
      readFileSync(path.join(root, file), 'utf8')
        .split('\n')
        .flatMap((line, index) => lineProblems({ file, line, number: index + 1, extensions })),
    );
}
