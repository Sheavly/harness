import { readdirSync, readFileSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { join, relative, sep } from 'node:path';

const MODULE_NAMES = new Set(builtinModules);
const COMPUTED = '(a module name the scan cannot read)';

/**
 * The ways a module is named without a call: `from '…'` (after `import` or `export`, which may span
 * lines) and `import '…'`. Comments are not stripped: a comment that spells one out is reported
 * too, since stripping them could hide a real import behind a string that holds `/*`.
 */
const NAMED_PATTERNS = [
  /\b(?:import|export)\b[^'"`;]*?\bfrom\s*['"]([^'"]+)['"]/g,
  /\bimport\s*['"]([^'"]+)['"]/g,
];

/** `import(` and `require(`, but not a method of that name (`loader.import(`). */
const CALL_PATTERN = /(?<![.\w])(?:import|require)\s*\(\s*/g;

/**
 * The name a call holds when its whole first argument is a plain literal: a template with `${}`
 * is not one, nor is `'node:' + name`.
 */
const PLAIN_LITERAL = /^(['"`])([^'"`$\\\n]*)\1\s*[),]/;

/** Ways to reach Node's own modules or globals that name no module. */
const RUNTIME_PATTERNS = [
  /\bcreateRequire\b/g,
  /\bprocess\.(?:binding|versions)\b/g,
  /\bglobalThis\.process\b/g,
];

/** A module of a `testing/` folder or a `.fake` file: it holds what only tests may. */
const TEST_HELPER = /(?:^|\/)testing(?:\/|$)|\.fake(?:\.|$)/;

const TEST_ONLY_FOLDERS = new Set(['__tests__', 'testing']);
const TEST_ONLY_FILE = /\.(?:test|fake)\.[cm]?[jt]sx?$/;
const SOURCE_FILE = /\.[cm]?[jt]sx?$/;

type Hit = { at: number; text: string };

/** Where a module is named in `source`: its name, or undefined when the scan cannot read it. */
function mentionsIn(source: string): { at: number; specifier: string | undefined }[] {
  const named = NAMED_PATTERNS.flatMap((pattern) =>
    [...source.matchAll(pattern)].map((match) => ({ at: match.index, specifier: match[1] })),
  );
  const called = [...source.matchAll(CALL_PATTERN)].map((match) => ({
    at: match.index,
    specifier: PLAIN_LITERAL.exec(source.slice(match.index + match[0].length))?.[2],
  }));

  return [...named, ...called];
}

function isNodeBuiltin(specifier: string): boolean {
  return specifier.startsWith('node:') || MODULE_NAMES.has(specifier);
}

function inOrder(hits: Hit[]): string[] {
  return hits.sort((left, right) => left.at - right.at).map(({ text }) => text);
}

/**
 * What in `source` reaches for Node, in order: a built-in module it imports (a `node:` name or a
 * bare one like `fs`) by any static, dynamic or `require` form, a module name the scan cannot read
 * (a computed or templated one cannot be shown safe), `createRequire`, `process.binding`,
 * `process.versions` and `globalThis.process`. It reads text; it is a net, not a proof.
 */
export function nodeUsesIn(params: { source: string }): string[] {
  const { source } = params;
  const modules = mentionsIn(source).flatMap(({ at, specifier }) => {
    if (specifier === undefined) return [{ at, text: COMPUTED }];

    return isNodeBuiltin(specifier) ? [{ at, text: specifier }] : [];
  });
  const runtime = RUNTIME_PATTERNS.flatMap((pattern) =>
    [...source.matchAll(pattern)].map((match) => ({ at: match.index, text: match[0] })),
  );

  return inOrder([...modules, ...runtime]);
}

/** The modules of a `testing/` folder or a `.fake` file that `source` imports, in order. */
export function testImportsIn(params: { source: string }): string[] {
  const hits = mentionsIn(params.source).flatMap(({ at, specifier }) =>
    specifier !== undefined && TEST_HELPER.test(specifier) ? [{ at, text: specifier }] : [],
  );

  return inOrder(hits);
}

/** The production source files under `folder`: no test, fake or `testing/` file. Paths are absolute. */
export function productionSourceFiles(params: { folder: string }): string[] {
  const { folder } = params;

  return readdirSync(folder, { recursive: true, encoding: 'utf8' })
    .filter((path) => SOURCE_FILE.test(path) && !TEST_ONLY_FILE.test(path))
    .filter((path) => !path.split(sep).some((part) => TEST_ONLY_FOLDERS.has(part)))
    .map((path) => join(folder, path));
}

function findingsUnder(params: {
  folder: string;
  find: (params: { source: string }) => string[];
}): string[] {
  const { folder, find } = params;

  return productionSourceFiles({ folder }).flatMap((file) =>
    find({ source: readFileSync(file, 'utf8') }).map(
      (text) => `${relative(folder, file)}: ${text}`,
    ),
  );
}

/** Each way a production file under `folder` reaches for Node (`nodeUsesIn`), as `file: finding`. */
export function nodeUsesUnder(params: { folder: string }): string[] {
  return findingsUnder({ folder: params.folder, find: nodeUsesIn });
}

/** Each test module a production file under `folder` imports (`testImportsIn`), as `file: name`. */
export function testImportsUnder(params: { folder: string }): string[] {
  return findingsUnder({ folder: params.folder, find: testImportsIn });
}
