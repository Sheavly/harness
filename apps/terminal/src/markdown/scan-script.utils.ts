import {
  CLASS_WORDS,
  CONTEXTUAL_WORDS,
  JSX_NAME,
  MAX_SCRIPT_FRAMES,
  NAME_FOLLOWER,
  PASCAL_CASE,
  PRIMITIVE_TYPES,
  REGEX_FLAGS,
  REGEX_PRECEDING_WORDS,
  SCRIPT_DECORATOR,
  SCRIPT_IDENT,
  SCRIPT_NUMBER,
  SPACES,
  TYPE_LEAD,
  TYPE_WORDS,
} from './highlight.constants.js';
import type {
  CodeEmit,
  CodeLanguage,
  CodeStyle,
  HighlightState,
  ScriptFrame,
} from './markdown.types.js';
import { advanceCursor, quotedLength } from './scan-cursor.utils.js';

const wordSet = (words: string): ReadonlySet<string> => new Set(words.split(' '));

// Built once: they are read for every word of every highlighted line.
const REGEX_BEFORE = wordSet(REGEX_PRECEDING_WORDS);
const CLASS_BEFORE = wordSet(CLASS_WORDS);
const TYPE_BEFORE = wordSet(TYPE_WORDS);
const PRIMITIVES = wordSet(PRIMITIVE_TYPES);
const TYPE_LEADS = wordSet(TYPE_LEAD);
const CONTEXTUAL = wordSet(CONTEXTUAL_WORDS);

/** Where a scan of one line is: it moves right, and every step takes at least one character. */
type Cursor = {
  line: string;
  at: number;
  frames: ScriptFrame[];
  language: CodeLanguage;
  emit: CodeEmit;
  /** The last token that is not a space or a comment: what decides `/` and `<`. */
  prev: string;
  /** Whether that token ended a value (a name, a number, a string, `)`), so `/` divides. */
  value: boolean;
  /** Set when a regular expression found no end on this line: no later `/` is tried as one. */
  regexDead: boolean;
};

/**
 * Reads one line of TypeScript or JavaScript (and JSX where the language has it), giving each
 * piece to `emit` in order. It reads tokens, not grammar: a regular expression is told from a
 * division by the token before it, a type by its keyword or its capital letter, and a JSX tag by
 * what precedes its `<`. Every step takes at least one character and no pattern backtracks, so the
 * time is linear in the line. Returns what the next line starts inside (a comment, a template
 * literal and its `${}` code, a JSX tag or its children), outermost first and at most
 * `MAX_SCRIPT_FRAMES` deep.
 */
export function scanScript(params: {
  line: string;
  state: HighlightState;
  language: CodeLanguage;
  emit: CodeEmit;
}): HighlightState {
  const { line, language, emit, state } = params;
  const cursor: Cursor = {
    line,
    at: 0,
    frames: state?.kind === 'script' ? [...state.frames] : [],
    language,
    emit,
    prev: '',
    value: false,
    regexDead: false,
  };

  while (cursor.at < line.length) stepScript(cursor);

  return cursor.frames.length === 0 ? undefined : { kind: 'script', frames: cursor.frames };
}

function stepScript(cursor: Cursor): void {
  const top = cursor.frames.at(-1);

  if (top?.kind === 'comment') {
    readBlockComment(cursor);

    return;
  }

  if (top?.kind === 'template') {
    readTemplateText(cursor);

    return;
  }

  if (top?.kind === 'tag') {
    readTag({ cursor, tag: top });

    return;
  }

  if (top?.kind === 'children') {
    readChildren(cursor);

    return;
  }

  readCode(cursor);
}

function markToken(params: { cursor: Cursor; prev: string; value: boolean }): void {
  params.cursor.prev = params.prev;
  params.cursor.value = params.value;
}

function hasRoom(cursor: Cursor): boolean {
  return cursor.frames.length < MAX_SCRIPT_FRAMES;
}

function replaceTop(params: { cursor: Cursor; frame: ScriptFrame }): void {
  params.cursor.frames.pop();
  params.cursor.frames.push(params.frame);
}

function readBlockComment(cursor: Cursor): void {
  const end = cursor.line.indexOf('*/', cursor.at);

  if (end < 0) {
    advanceCursor({ cursor, style: 'comment', length: cursor.line.length });

    return;
  }

  advanceCursor({ cursor, style: 'comment', length: end + 2 - cursor.at });
  cursor.frames.pop();
}

/** Template text up to its end, or to a `${` that starts code; a `\` escapes the next character. */
function readTemplateText(cursor: Cursor): void {
  const { line, at } = cursor;
  let index = at;

  while (index < line.length) {
    const character = line.charAt(index);

    if (character === '\\') {
      index += 2;
    } else if (character === '`') {
      advanceCursor({ cursor, style: 'string', length: index + 1 - at });
      cursor.frames.pop();
      markToken({ cursor, prev: '`', value: true });

      return;
    } else if (character === '$' && line.charAt(index + 1) === '{' && hasRoom(cursor)) {
      advanceCursor({ cursor, style: 'string', length: index - at });
      advanceCursor({ cursor, style: 'plain', length: 2 });
      cursor.frames.push({ kind: 'braces', depth: 0 });
      markToken({ cursor, prev: '${', value: false });

      return;
    } else {
      index += 1;
    }
  }

  advanceCursor({ cursor, style: 'string', length: line.length });
}

/** Code: at the top of a line, or inside the `{}` of a `${}` or of a JSX expression. */
function readCode(cursor: Cursor): void {
  const { line, at, language } = cursor;
  const character = line.charAt(at);

  if (character === ' ') {
    readSpaces(cursor);

    return;
  }

  if (character === '/') {
    readSlash(cursor);

    return;
  }

  if (character === '"' || character === "'") {
    readQuoted({ cursor, quote: character });

    return;
  }

  if (character === '`' && hasRoom(cursor)) {
    startTemplate(cursor);

    return;
  }

  if (isDigit(character) || (character === '.' && isDigit(line.charAt(at + 1)))) {
    readNumber(cursor);

    return;
  }

  if (character === '@' && readDecorator(cursor)) return;

  if (character === '<' && language.jsx && !cursor.value && opensTag({ line, index: at + 1 })) {
    startTag(cursor);

    return;
  }

  if (character === '{' || character === '}') {
    readBrace(cursor);

    return;
  }

  SCRIPT_IDENT.lastIndex = at;

  const word = SCRIPT_IDENT.exec(line)?.[0];

  if (word === undefined) readPunctuation(cursor);
  else readWord({ cursor, word });
}

const isDigit = (character: string): boolean => character >= '0' && character <= '9';

function readSpaces(cursor: Cursor): void {
  SPACES.lastIndex = cursor.at;

  const spaces = SPACES.exec(cursor.line)?.[0] ?? ' ';

  advanceCursor({ cursor, style: 'plain', length: spaces.length });
}

/** `//` and `/* *\/` comments, a regular expression where one can start, else a division. */
function readSlash(cursor: Cursor): void {
  const { line, at } = cursor;
  const next = line.charAt(at + 1);

  if (next === '/') {
    advanceCursor({ cursor, style: 'comment', length: line.length });

    return;
  }

  if (next === '*') {
    const end = line.indexOf('*/', at + 2);

    advanceCursor({ cursor, style: 'comment', length: end < 0 ? line.length : end + 2 - at });
    if (end < 0 && hasRoom(cursor)) cursor.frames.push({ kind: 'comment' });

    return;
  }

  if (!cursor.value && !cursor.regexDead) {
    const length = regexLength(cursor);

    if (length > 0) {
      advanceCursor({ cursor, style: 'regex', length });
      markToken({ cursor, prev: '/', value: true });

      return;
    }

    cursor.regexDead = true;
  }

  advanceCursor({ cursor, style: 'plain', length: 1 });
  markToken({ cursor, prev: '/', value: false });
}

/** The length of the regular expression literal at the cursor with its flags, or 0 when it has no end on the line. */
function regexLength(cursor: Cursor): number {
  const { line, at } = cursor;
  let inClass = false;
  let index = at + 1;

  while (index < line.length) {
    const character = line.charAt(index);

    if (character === '\\') {
      index += 2;
    } else if (character === '[') {
      inClass = true;
      index += 1;
    } else if (character === ']') {
      inClass = false;
      index += 1;
    } else if (character === '/' && !inClass) {
      REGEX_FLAGS.lastIndex = index + 1;

      return index + 1 + (REGEX_FLAGS.exec(line)?.[0].length ?? 0) - at;
    } else {
      index += 1;
    }
  }

  return 0;
}

/** A string up to its closing quote or the end of the line; a `\` escapes the next character. */
function readQuoted(params: { cursor: Cursor; quote: string }): void {
  const { cursor, quote } = params;
  const length = quotedLength({ line: cursor.line, at: cursor.at });

  advanceCursor({ cursor, style: 'string', length });
  markToken({ cursor, prev: quote, value: true });
}

function startTemplate(cursor: Cursor): void {
  cursor.frames.push({ kind: 'template' });
  advanceCursor({ cursor, style: 'string', length: 1 });
}

function readNumber(cursor: Cursor): void {
  SCRIPT_NUMBER.lastIndex = cursor.at;

  const length = SCRIPT_NUMBER.exec(cursor.line)?.[0].length ?? 1;

  advanceCursor({ cursor, style: 'number', length });
  markToken({ cursor, prev: '0', value: true });
}

/** `@name` as a decorator; false when the `@` is alone. */
function readDecorator(cursor: Cursor): boolean {
  SCRIPT_DECORATOR.lastIndex = cursor.at;

  const decorator = SCRIPT_DECORATOR.exec(cursor.line)?.[0];

  if (decorator === undefined) return false;

  advanceCursor({ cursor, style: 'decorator', length: decorator.length });
  markToken({ cursor, prev: decorator, value: true });

  return true;
}

/** `{` and `}`: counted inside a `${}` or a JSX expression, where the matching `}` ends it. */
function readBrace(cursor: Cursor): void {
  const top = cursor.frames.at(-1);
  const opens = cursor.line.charAt(cursor.at) === '{';

  if (top?.kind === 'braces') {
    if (opens) replaceTop({ cursor, frame: { kind: 'braces', depth: top.depth + 1 } });
    else if (top.depth === 0) cursor.frames.pop();
    else replaceTop({ cursor, frame: { kind: 'braces', depth: top.depth - 1 } });
  }

  advanceCursor({ cursor, style: 'plain', length: 1 });
  markToken({ cursor, prev: opens ? '{' : '}', value: !opens });
}

function readPunctuation(cursor: Cursor): void {
  const { line, at } = cursor;
  const character = line.charAt(at);
  let token = character;

  if (line.startsWith('...', at)) token = '...';
  else if (line.startsWith('?.', at) && !isDigit(line.charAt(at + 2))) token = '?.';
  else if (line.startsWith('=>', at)) token = '=>';

  advanceCursor({ cursor, style: 'plain', length: token.length });
  markToken({ cursor, prev: token, value: character === ')' || character === ']' });
}

function readWord(params: { cursor: Cursor; word: string }): void {
  const { cursor, word } = params;
  const afterDot = cursor.prev === '.' || cursor.prev === '?.';
  const style = wordStyle({ cursor, word, afterDot });

  advanceCursor({ cursor, style, length: word.length });
  markToken({ cursor, prev: word, value: afterDot || !REGEX_BEFORE.has(word) });
}

/**
 * What a word is. A property after a dot is nothing. A type is the name after `class`/`extends`
 * (and in TypeScript `type`, `interface`, `enum`...), a built-in type name after `:`, `|`, `&`,
 * `<` or `as`, and any capitalised name that has a lower-case letter in it (`Promise`, not
 * `MAX_DELAY`); a word that is also a name (`type`, `of`) is a keyword unless a `:`, `,`, `=`, `)`,
 * `;` or `.` follows it.
 */
function wordStyle(params: { cursor: Cursor; word: string; afterDot: boolean }): CodeStyle {
  const { cursor, word, afterDot } = params;
  const { prev, language } = cursor;

  if (afterDot) return 'plain';

  const isKeyword = language.keywords.has(word);
  const declared = CLASS_BEFORE.has(prev) || (language.typed && TYPE_BEFORE.has(prev));

  if (declared && !isKeyword) return 'type';
  if (language.typed && PRIMITIVES.has(word) && TYPE_LEADS.has(prev)) return 'type';

  if (isKeyword) {
    NAME_FOLLOWER.lastIndex = cursor.at + word.length;

    return CONTEXTUAL.has(word) && NAME_FOLLOWER.test(cursor.line) ? 'plain' : 'keyword';
  }

  return PASCAL_CASE.test(word) ? 'type' : 'plain';
}

/** Whether `<` at `index - 1` starts a JSX tag: a name or `>` (a fragment) follows it. */
function opensTag(params: { line: string; index: number }): boolean {
  const { line, index } = params;

  if (line.charAt(index) === '>') return true;

  SCRIPT_IDENT.lastIndex = index;

  return SCRIPT_IDENT.test(line);
}

function startTag(cursor: Cursor): void {
  if (!hasRoom(cursor)) {
    readPunctuation(cursor);

    return;
  }

  cursor.frames.push({ kind: 'tag', closing: false, named: false });
  advanceCursor({ cursor, style: 'plain', length: 1 });
  markToken({ cursor, prev: '<', value: false });

  return undefined;
}

/** Inside `<...>`: the name, the attributes with their strings and `{}` values, and the end `>` or `/>`. */
function readTag(params: { cursor: Cursor; tag: Extract<ScriptFrame, { kind: 'tag' }> }): void {
  const { cursor, tag } = params;
  const { line, at } = cursor;
  const character = line.charAt(at);

  if (character === ' ') {
    readSpaces(cursor);

    return;
  }

  if (character === '/' && line.charAt(at + 1) === '>') {
    advanceCursor({ cursor, style: 'plain', length: 2 });
    cursor.frames.pop();
    markToken({ cursor, prev: '/>', value: true });

    return undefined;
  }

  if (character === '>') {
    advanceCursor({ cursor, style: 'plain', length: 1 });
    markToken({ cursor, prev: '>', value: tag.closing });

    if (tag.closing) cursor.frames.pop();
    else replaceTop({ cursor, frame: { kind: 'children' } });

    return undefined;
  }

  if (character === '{' && hasRoom(cursor)) {
    pushBraces(cursor);

    return;
  }

  if (character === '"' || character === "'") {
    readQuoted({ cursor, quote: character });

    return;
  }

  JSX_NAME.lastIndex = at;

  const name = JSX_NAME.exec(line)?.[0];

  if (name === undefined) {
    advanceCursor({ cursor, style: 'plain', length: 1 });

    return;
  }

  advanceCursor({ cursor, style: tag.named ? 'attribute' : 'tag', length: name.length });
  replaceTop({ cursor, frame: { ...tag, named: true } });

  return undefined;
}

function pushBraces(cursor: Cursor): void {
  cursor.frames.push({ kind: 'braces', depth: 0 });
  advanceCursor({ cursor, style: 'plain', length: 1 });
  markToken({ cursor, prev: '{', value: false });
}

/** JSX children: text that is not code, up to a `{` expression, a `<` that opens a tag, or `</`. */
function readChildren(cursor: Cursor): void {
  const { line, at } = cursor;
  let index = at;

  while (index < line.length && line.charAt(index) !== '<' && line.charAt(index) !== '{') {
    index += 1;
  }

  if (index > at) {
    advanceCursor({ cursor, style: 'plain', length: index - at });

    return;
  }

  if (line.charAt(at) === '{' && hasRoom(cursor)) {
    pushBraces(cursor);

    return;
  }

  if (line.charAt(at) === '<' && line.charAt(at + 1) === '/') {
    replaceTop({ cursor, frame: { kind: 'tag', closing: true, named: false } });
    advanceCursor({ cursor, style: 'plain', length: 2 });

    return undefined;
  }

  if (line.charAt(at) === '<' && opensTag({ line, index: at + 1 }) && hasRoom(cursor)) {
    startTag(cursor);

    return;
  }

  advanceCursor({ cursor, style: 'plain', length: 1 });
}
