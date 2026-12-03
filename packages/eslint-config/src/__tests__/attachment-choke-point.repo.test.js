import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { listWorkspaces } from '../layout.utils.js';
import { isTestOrFake } from '../test-paths.utils.js';

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..');

/**
 * What only the loop's presentation may reach: turning an attachment reference into bytes or file
 * text (`presentMessages`), the text built from a file's content (`renderAttachmentText`) and the
 * modules that hold them. A module path is matched whatever form names it (an import, an
 * `export ... from`, a dynamic `import(`), with or without an extension. Hooks, summaries and
 * adapters never see either, so the model is shown a file in exactly one place.
 */
const GUARDED = [
  { what: 'presentMessages', pattern: /\bpresentMessages\b/ },
  { what: 'renderAttachmentText', pattern: /\brenderAttachmentText\b/ },
  {
    what: 'the attachment prompt module',
    pattern: /[/'"`]attachment\.prompt(\.[cm]?[jt]sx?)?['"`]/,
  },
  { what: 'the present helper module', pattern: /[/'"`]present\.helper(\.[cm]?[jt]sx?)?['"`]/ },
];

/**
 * The only production source that may use them: core's attachment module, and the one loop file
 * that presents a view for a provider. The rest of the loop (hooks, summaries, turns) is guarded
 * like every other workspace.
 */
const ALLOWED_PREFIXES = [
  'packages/core/src/attachment/',
  'packages/loop/src/attachments/present-view.helper.ts',
];

const SOURCE_FILE = /\.(ts|tsx|js|mjs|cjs|cts|mts)$/;

function sourceFilesIn(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);

    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : sourceFilesIn(file);

    return SOURCE_FILE.test(entry.name) ? [file] : [];
  });
}

/** Where the comment that starts at `index` ends, or `index` when none starts there. */
function commentEnd(params) {
  const { text, index } = params;

  if (text[index] !== '/') return index;

  if (text[index + 1] === '/') {
    const newline = text.indexOf('\n', index);

    return newline === -1 ? text.length : newline;
  }

  if (text[index + 1] !== '*') return index;

  const close = text.indexOf('*/', index + 2);

  return close === -1 ? text.length : close + 2;
}

/**
 * The code of a file without its comments: a name in prose is not a call. A scan, not a pattern,
 * so a `/*` inside a string (a glob like "src/**\/*.ts") does not start a comment that hides code,
 * and strings are kept whole, since a module path is one. A quote that is not closed on its line
 * ends there (an apostrophe in a regular expression must not swallow the file); a regular
 * expression that holds `//` hides the rest of its own line, which is the scan's one blind spot.
 */
function withoutComments(text) {
  let code = '';
  let quote;
  let index = 0;

  while (index < text.length) {
    const char = text[index];

    if (quote) {
      code += char;
      // An escape keeps the character after it out of the quote's way.
      if (char === '\\') code += text[++index] ?? '';
      else if (char === quote || (char === '\n' && quote !== '`')) quote = undefined;

      index += 1;
      continue;
    }

    const end = commentEnd({ text, index });

    if (end > index) {
      code += ' ';
      index = end;
      continue;
    }

    if (char === '"' || char === "'" || char === '`') quote = char;

    code += char;
    index += 1;
  }

  return code;
}

/**
 * Every production source file of every workspace (found from the workspaces, so a new one is
 * covered with no edit here) that uses a guarded name outside the places that may.
 */
function chokePointProblems(root) {
  return listWorkspaces(root).flatMap(({ dir, relative }) => {
    const src = path.join(dir, 'src');

    if (!existsSync(src)) return [];

    return sourceFilesIn(src).flatMap((file) => {
      const inSrc = path.relative(src, file);
      const repoPath = `${relative}/src/${inSrc}`.split(path.sep).join('/');

      if (isTestOrFake(inSrc) || ALLOWED_PREFIXES.some((prefix) => repoPath.startsWith(prefix))) {
        return [];
      }

      const text = withoutComments(readFileSync(file, 'utf8'));

      return GUARDED.filter(({ pattern }) => pattern.test(text)).map(
        ({ what }) => `${repoPath} uses ${what}`,
      );
    });
  });
}

describe('presenting attachments to a model is the loop’s alone', () => {
  it('no production source outside core’s attachment module and the loop uses it', () => {
    expect(chokePointProblems(REPO_ROOT)).toEqual([]);
  });

  it('still guards names that exist, so a rename cannot make the check pass for nothing', () => {
    const read = (file) => readFileSync(path.join(REPO_ROOT, file), 'utf8');

    expect(read('packages/core/src/attachment/present.helper.ts')).toMatch(
      /export async function presentMessages\b/,
    );
    expect(read('packages/core/src/attachment/attachment.prompt.ts')).toMatch(
      /export function renderAttachmentText\b/,
    );
    expect(read('packages/loop/src/attachments/present-view.helper.ts')).toMatch(
      /\bpresentMessages\b/,
    );
  });
});

describe('the scan itself', () => {
  const roots = [];

  afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  });

  /** A temp repo with one workspace holding `files` (paths below its `src/`). */
  function repoWith(workspace, files) {
    const root = mkdtempSync(path.join(tmpdir(), 'choke-point-'));

    roots.push(root);
    writeFileSync(
      path.join(root, 'package.json'),
      JSON.stringify({ name: 'monorepo', workspaces: ['packages/*', 'extensions/*', 'apps/*'] }),
    );
    mkdirSync(path.join(root, workspace), { recursive: true });
    writeFileSync(
      path.join(root, workspace, 'package.json'),
      JSON.stringify({ name: `@sheavly/${path.basename(workspace)}` }),
    );

    for (const [name, text] of Object.entries(files)) {
      const file = path.join(root, workspace, 'src', name);

      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, text);
    }

    return root;
  }

  it('fails a production helper, in any workspace, that calls presentMessages', () => {
    const root = repoWith('extensions/notes', {
      'view/view.helper.ts': 'await presentMessages({ messages });',
    });

    expect(chokePointProblems(root)).toEqual([
      'extensions/notes/src/view/view.helper.ts uses presentMessages',
    ]);
  });

  it('fails an import of the attachment prompt module and a use of its renderer', () => {
    const root = repoWith('packages/summary', {
      'a/a.utils.ts':
        "import { renderAttachmentText } from '@sheavly/core/attachment/attachment.prompt';",
    });

    expect(chokePointProblems(root)).toEqual([
      'packages/summary/src/a/a.utils.ts uses renderAttachmentText',
      'packages/summary/src/a/a.utils.ts uses the attachment prompt module',
    ]);
  });

  it('guards the rest of the loop: hooks and summaries are no more allowed than any workspace', () => {
    const root = repoWith('packages/loop', {
      'hooks/h.helper.ts': 'presentMessages();',
      'summary/s.utils.ts': "import { namedLine } from './x'; renderAttachmentText();",
      'attachments/other.helper.ts': 'presentMessages();',
    });

    expect(chokePointProblems(root).toSorted()).toEqual([
      'packages/loop/src/attachments/other.helper.ts uses presentMessages',
      'packages/loop/src/hooks/h.helper.ts uses presentMessages',
      'packages/loop/src/summary/s.utils.ts uses renderAttachmentText',
    ]);
  });

  it('accepts only the loop’s present-view helper', () => {
    const root = repoWith('packages/loop', {
      'attachments/present-view.helper.ts': 'presentMessages();',
    });

    expect(chokePointProblems(root)).toEqual([]);
  });

  it.each([
    [
      'import with an extension',
      "import { x } from '@sheavly/core/attachment/attachment.prompt.ts';",
    ],
    ['import with none', "import { x } from '../attachment.prompt';"],
    ['re-export of everything', "export * from '@sheavly/core/attachment/present.helper';"],
    ['named re-export', "export { presentMessages as p } from '../present.helper.js';"],
    ['dynamic import', "const m = await import('@sheavly/core/attachment/present.helper');"],
    [
      'dynamic import of a template',
      'const m = await import(`@sheavly/core/attachment/attachment.prompt`);',
    ],
  ])('fails a %s of the guarded modules', (_name, source) => {
    const root = repoWith('packages/summary', { 'a/a.utils.ts': source });

    expect(chokePointProblems(root)).not.toEqual([]);
  });

  it('is not hidden by a /* inside a string: the scan reads strings before comments', () => {
    const root = repoWith('packages/summary', {
      'a/a.utils.ts': 'const glob = "src/**/*.ts";\npresentMessages();\n/* end */',
    });

    expect(chokePointProblems(root)).toEqual([
      'packages/summary/src/a/a.utils.ts uses presentMessages',
    ]);
  });

  it('still lets a real comment after a string hide a name', () => {
    const root = repoWith('packages/summary', {
      'a/a.utils.ts':
        'const a = "x"; // presentMessages\n/* renderAttachmentText */ const b = `y`;',
    });

    expect(chokePointProblems(root)).toEqual([]);
  });

  it('scans .cts and .mts files and the sources of an app', () => {
    const root = repoWith('apps/terminal', {
      'a/a.cts': 'presentMessages();',
      'a/b.mts': 'renderAttachmentText();',
    });

    expect(chokePointProblems(root).toSorted()).toEqual([
      'apps/terminal/src/a/a.cts uses presentMessages',
      'apps/terminal/src/a/b.mts uses renderAttachmentText',
    ]);
  });

  it('accepts core’s attachment module, and tests and fakes anywhere', () => {
    const core = repoWith('packages/core', { 'attachment/y.helper.ts': 'presentMessages();' });
    const tests = repoWith('packages/tools', {
      'x/__tests__/x.test.ts': 'presentMessages();',
      'testing/x.fake.ts': 'presentMessages();',
    });

    expect(chokePointProblems(core)).toEqual([]);
    expect(chokePointProblems(tests)).toEqual([]);
  });

  it('lets a comment name them, since prose calls nothing', () => {
    const root = repoWith('packages/host', {
      'a/a.helper.ts':
        '/* reviewed presentMessages */\n// renderAttachmentText is the loops\nexport {};',
    });

    expect(chokePointProblems(root)).toEqual([]);
  });

  it('does not accept the rest of core, which only looks like the allowed folder', () => {
    const root = repoWith('packages/core', {
      'attachments-more/z.helper.ts': 'presentMessages();',
    });

    expect(chokePointProblems(root)).toEqual([
      'packages/core/src/attachments-more/z.helper.ts uses presentMessages',
    ]);
  });
});
