import type { CodeLanguageSpec } from './markdown.types.js';

// TypeScript's words are JavaScript's and the types': a plain `.js` fence does not colour the latter.
const TYPESCRIPT: CodeLanguageSpec = {
  family: 'script',
  typed: true,
  jsx: false,
  keyStrings: false,
  keywords:
    'const let var function return if else for while do switch case break continue new class extends import export from default async await try catch finally throw typeof instanceof in of as void delete yield static this super null undefined true false with debugger type interface enum namespace module declare abstract readonly satisfies keyof infer is asserts implements public private protected override accessor never unknown any unique global',
  lineComment: '//',
  blockComments: true,
  strings: ['"', "'", '`'],
  multilineStrings: ['`'],
};

const TSX: CodeLanguageSpec = {
  family: 'script',
  typed: true,
  jsx: true,
  keyStrings: false,
  keywords:
    'const let var function return if else for while do switch case break continue new class extends import export from default async await try catch finally throw typeof instanceof in of as void delete yield static this super null undefined true false with debugger type interface enum namespace module declare abstract readonly satisfies keyof infer is asserts implements public private protected override accessor never unknown any unique global',
  lineComment: '//',
  blockComments: true,
  strings: ['"', "'", '`'],
  multilineStrings: ['`'],
};

// JSX is read in plain JavaScript too: React examples are tagged `js` as often as `jsx`.
const JAVASCRIPT: CodeLanguageSpec = {
  family: 'script',
  typed: false,
  jsx: true,
  keyStrings: false,
  keywords:
    'const let var function return if else for while do switch case break continue new class extends import export from default async await try catch finally throw typeof instanceof in of as void delete yield static this super null undefined true false with debugger',
  lineComment: '//',
  blockComments: true,
  strings: ['"', "'", '`'],
  multilineStrings: ['`'],
};

const CSS: CodeLanguageSpec = {
  family: 'css',
  typed: false,
  jsx: false,
  keyStrings: false,
  keywords: '',
  lineComment: undefined,
  blockComments: true,
  strings: ['"', "'"],
  multilineStrings: [],
};

// SCSS and Less add `//` comments; their nesting, `$var`, `@var` and mixins are read as CSS is.
const SCSS: CodeLanguageSpec = {
  family: 'css',
  typed: false,
  jsx: false,
  keyStrings: false,
  keywords: '',
  lineComment: '//',
  blockComments: true,
  strings: ['"', "'"],
  multilineStrings: [],
};

const JSON_DATA: CodeLanguageSpec = {
  family: 'generic',
  typed: false,
  jsx: false,
  keyStrings: true,
  keywords: 'true false null',
  lineComment: undefined,
  blockComments: false,
  strings: ['"'],
  multilineStrings: [],
};

// Strict JSON has no comments; `jsonc` (VS Code settings, tsconfig) has both kinds.
const JSONC: CodeLanguageSpec = {
  family: 'generic',
  typed: false,
  jsx: false,
  keyStrings: true,
  keywords: 'true false null',
  lineComment: '//',
  blockComments: true,
  strings: ['"'],
  multilineStrings: [],
};

const SHELL: CodeLanguageSpec = {
  family: 'generic',
  typed: false,
  jsx: false,
  keyStrings: false,
  keywords:
    'if then elif else fi for while until do done case esac in function select return exit export local set unset source',
  lineComment: '#',
  blockComments: false,
  strings: ['"', "'"],
  multilineStrings: [],
};

const PYTHON: CodeLanguageSpec = {
  family: 'generic',
  typed: false,
  jsx: false,
  keyStrings: false,
  keywords:
    'def class return if elif else for while in not and or is import from as with try except finally raise pass break continue lambda yield async await global nonlocal None True False',
  lineComment: '#',
  blockComments: false,
  strings: ['"""', "'''", '"', "'"],
  multilineStrings: ['"""', "'''"],
};

const GO: CodeLanguageSpec = {
  family: 'generic',
  typed: false,
  jsx: false,
  keyStrings: false,
  keywords:
    'package import func return if else for range switch case default break continue go defer select chan map struct interface type var const fallthrough goto nil true false',
  lineComment: '//',
  blockComments: true,
  strings: ['"', '`', "'"],
  multilineStrings: ['`'],
};

// No `'` string: in Rust it also starts a lifetime, which has no closing quote.
const RUST: CodeLanguageSpec = {
  family: 'generic',
  typed: false,
  jsx: false,
  keyStrings: false,
  keywords:
    'fn let mut const static struct enum impl trait pub use mod crate self Self super match if else for while loop return break continue as in where async await move ref type unsafe dyn true false',
  lineComment: '//',
  blockComments: true,
  strings: ['"'],
  multilineStrings: [],
};

/** The languages whose code is coloured, by the (lower-case) tag a fence names them with. */
export const LANGUAGES: Record<string, CodeLanguageSpec> = {
  ts: TYPESCRIPT,
  typescript: TYPESCRIPT,
  tsx: TSX,
  js: JAVASCRIPT,
  jsx: JAVASCRIPT,
  javascript: JAVASCRIPT,
  mjs: JAVASCRIPT,
  cjs: JAVASCRIPT,
  node: JAVASCRIPT,
  css: CSS,
  scss: SCSS,
  less: SCSS,
  json: JSON_DATA,
  jsonc: JSONC,
  sh: SHELL,
  bash: SHELL,
  zsh: SHELL,
  shell: SHELL,
  py: PYTHON,
  python: PYTHON,
  go: GO,
  golang: GO,
  rs: RUST,
  rust: RUST,
};

/**
 * The language of a source file by its extension (lower-case, with the dot), for output that
 * comes from a known path: a file read, a search match. Anything else is not guessed.
 */
export const EXTENSION_LANGUAGES: Record<string, string> = {
  '.ts': 'ts',
  '.mts': 'ts',
  '.cts': 'ts',
  '.tsx': 'tsx',
  '.js': 'js',
  '.jsx': 'jsx',
  '.mjs': 'js',
  '.cjs': 'js',
  '.css': 'css',
  '.scss': 'scss',
  '.less': 'less',
  '.json': 'json',
};
