/**
 * How the reader of a code block tells its parts apart; each returns the text styled. Every
 * class has a way to be told by something other than colour (see `createCodePaint`).
 */
export type CodePaint = {
  keyword: (text: string) => string;
  string: (text: string) => string;
  number: (text: string) => string;
  comment: (text: string) => string;
  /** A type name (TypeScript) or a class name. */
  type: (text: string) => string;
  /** A regular expression literal. */
  regex: (text: string) => string;
  /** `@name` before a class or a member. */
  decorator: (text: string) => string;
  /** A tag name (JSX, or an element in a CSS selector). */
  tag: (text: string) => string;
  /** A JSX attribute, or the name in a CSS attribute selector. */
  attribute: (text: string) => string;
  /** A CSS property, or a JSON key. */
  property: (text: string) => string;
  /** A CSS class, id, pseudo class or pseudo element. */
  selector: (text: string) => string;
  /** A CSS custom property, `$var` or `@var`. */
  variable: (text: string) => string;
};

/** What a piece of code is, as far as painting it goes; `plain` is left as written. */
export type CodeStyle = keyof CodePaint | 'plain';

/** Takes the next piece of a line, in order: its class and its (already escaped) text. */
export type CodeEmit = (style: CodeStyle, text: string) => void;

/** What every scanner moves along a line: the text, where it is, and where pieces go. */
export type ScanCursor = { line: string; at: number; emit: CodeEmit };

/** Which scanner reads a language: the TypeScript and JavaScript one, CSS, or the generic one. */
export type CodeFamily = 'script' | 'css' | 'generic';

/** What a language's code is made of, as far as colouring it needs to know. */
export type CodeLanguage = {
  family: CodeFamily;
  /** Script: whether the TypeScript-only words and type names are read. */
  typed: boolean;
  /** Script: whether `<Tag attr="x">` is read as JSX. */
  jsx: boolean;
  /** Generic: whether a string followed by `:` is a key (JSON). */
  keyStrings: boolean;
  keywords: ReadonlySet<string>;
  /** What starts a comment that runs to the end of the line (`//`, `#`). */
  lineComment: string | undefined;
  /** Whether `/* ... *\/` is a comment, which may span lines. */
  blockComments: boolean;
  /** What opens a string, longest first; the same text closes it. */
  strings: readonly string[];
  /** The openers (of `strings`) whose string goes on past the end of a line. */
  multilineStrings: readonly string[];
};

/** A `CodeLanguage` as written down: its keywords are one space-separated string. */
export type CodeLanguageSpec = Omit<CodeLanguage, 'keywords'> & { keywords: string };

/** One level of what a script line is inside: a comment, a template, `{}` code, a JSX tag or its children. */
export type ScriptFrame =
  | { kind: 'comment' }
  | { kind: 'template' }
  | { kind: 'braces'; depth: number }
  | { kind: 'tag'; closing: boolean; named: boolean }
  | { kind: 'children' };

/** Where a CSS line starts: how deep in `{}`, what the current statement is, and whether in a comment. */
export type CssState = {
  kind: 'css';
  depth: number;
  mode: 'start' | 'selector' | 'value';
  comment: boolean;
};

/**
 * Where a line starts when an earlier one left something open: a comment or string (`text`), what
 * a script is inside (`script`, outermost first) or a CSS block. `undefined` is ordinary code.
 */
export type HighlightState =
  | { kind: 'text'; style: 'comment' | 'string'; end: string }
  | { kind: 'script'; frames: readonly ScriptFrame[] }
  | CssState
  | undefined;

/** The line of a code block, painted, and where the next line starts. */
export type HighlightedLine = { text: string; state: HighlightState };

/**
 * A fenced code block drawn as it is written: its opening border, each line of code as it
 * arrives, and its end. Each returns finished lines, cut to the screen's width.
 */
export type CodeFenceDrawing = {
  open: () => string[];
  line: (code: string) => string[];
  close: () => string[];
};
