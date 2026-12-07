import {
  CSS_AT_RULE,
  CSS_BANG,
  CSS_COLON,
  CSS_HEX,
  CSS_IDENT,
  CSS_NUMBER,
  CSS_PROPERTY,
  CSS_SELECTOR_NAME,
  CSS_VARIABLE,
  SPACES,
} from './highlight.constants.js';
import type {
  CodeEmit,
  CodeLanguage,
  CodeStyle,
  CssState,
  HighlightState,
} from './markdown.types.js';
import { advanceCursor, matchAt, quotedLength } from './scan-cursor.utils.js';

type StatementEnd = { index: number; kind: 'selector' | 'declaration' };

/** Where a scan of one line is; it moves right, and a statement's start always ends in a step that takes a character. */
type Cursor = {
  /** Where the line's statements end, found at the first statement; `endIndex` is the next one still ahead. */
  ends?: StatementEnd[];
  endIndex: number;
  line: string;
  at: number;
  depth: number;
  mode: CssState['mode'];
  comment: boolean;
  language: CodeLanguage;
  emit: CodeEmit;
};

/**
 * Reads one line of CSS (and SCSS and Less, as far as their nesting and `$var`/`@var` go),
 * giving each piece to `emit` in order. A statement is a selector if a `{` ends it and a
 * declaration if a `;` or `}` does, found by looking ahead on the line; one that does not end
 * on its line is a selector at the top level and a declaration inside a block. It reads tokens,
 * not grammar: SCSS interpolation, maps, mixins and Less guards are only coloured where they look
 * like CSS. Every step takes at least one character, no pattern backtracks and the look-ahead
 * is made once per line, so the work is linear in the line. Returns where the
 * next line starts: how deep in `{}`, what its statement is, and whether in a comment.
 */
export function scanCss(params: {
  line: string;
  state: HighlightState;
  language: CodeLanguage;
  emit: CodeEmit;
}): HighlightState {
  const { line, language, emit, state } = params;
  const css = state?.kind === 'css' ? state : undefined;
  const cursor: Cursor = {
    line,
    at: 0,
    endIndex: 0,
    depth: css?.depth ?? 0,
    mode: css?.mode ?? 'start',
    comment: css?.comment ?? false,
    language,
    emit,
  };

  while (cursor.at < line.length) stepCss(cursor);

  const { depth, mode, comment } = cursor;

  return depth === 0 && mode === 'start' && !comment
    ? undefined
    : { kind: 'css', depth, mode, comment };
}

function stepCss(cursor: Cursor): void {
  const { line, at, language } = cursor;
  const character = line.charAt(at);
  const next = line.charAt(at + 1);

  if (cursor.comment) {
    readComment(cursor);

    return;
  }

  if (character === ' ') {
    readSpaces(cursor);

    return;
  }

  if (character === '/' && next === '*') {
    readComment(cursor);

    return;
  }

  if (character === '/' && next === '/' && language.lineComment !== undefined) {
    advanceCursor({ cursor, style: 'comment', length: line.length });

    return;
  }

  if (character === '"' || character === "'") {
    readString(cursor);

    return;
  }

  if (cursor.mode === 'start') {
    readStatementStart(cursor);

    return;
  }

  if (cursor.mode === 'selector') {
    readSelector(cursor);

    return;
  }

  readValue(cursor);
}

function readSpaces(cursor: Cursor): void {
  const spaces = matchAt({ cursor, pattern: SPACES }) ?? ' ';

  advanceCursor({ cursor, style: 'plain', length: spaces.length });
}

/** A comment from `/*` (or from the start of a line inside one) to `*\/` or the end of the line. */
function readComment(cursor: Cursor): void {
  const from = cursor.comment ? cursor.at : cursor.at + 2;
  const end = cursor.line.indexOf('*/', from);

  cursor.comment = end < 0;
  advanceCursor({
    cursor,
    style: 'comment',
    length: end < 0 ? cursor.line.length : end + 2 - cursor.at,
  });
}

function readString(cursor: Cursor): void {
  advanceCursor({
    cursor,
    style: 'string',
    length: quotedLength({ line: cursor.line, at: cursor.at }),
  });
}

/**
 * What ends the statement that starts at the cursor: `{` makes it a selector, `;` or `}` a
 * declaration. The line is read for its ends once, at the first statement; parentheses are
 * counted from there, so a `(` never closed hides the ends after it from every later statement
 * too, instead of each statement reading the rest of the line again.
 */
function statementKind(cursor: Cursor): 'selector' | 'declaration' {
  const ends = (cursor.ends ??= findStatementEnds({ line: cursor.line, from: cursor.at }));

  while ((ends[cursor.endIndex]?.index ?? cursor.at) < cursor.at) cursor.endIndex += 1;

  const end = ends[cursor.endIndex];

  if (end !== undefined) return end.kind;

  return cursor.depth === 0 ? 'selector' : 'declaration';
}

/** Every `{`, `;` and `}` outside parentheses, strings, comments and `#{}`, in order, from `from` on. */
function findStatementEnds(params: { line: string; from: number }): StatementEnd[] {
  const { line, from } = params;
  const ends: StatementEnd[] = [];
  let parens = 0;

  for (let index = from; index < line.length; index++) {
    const character = line.charAt(index);

    if (character === '"' || character === "'") {
      index = skipString({ line, index });
    } else if (character === '/' && line.charAt(index + 1) === '*') {
      index = commentEnd({ line, index });
    } else if (character === '(') {
      parens += 1;
    } else if (character === ')') {
      parens = Math.max(0, parens - 1);
    } else if (parens === 0 && character === '{' && line.charAt(index - 1) === '#') {
      // `#{...}` is SCSS interpolation, not the start of a block.
      index = interpolationEnd({ line, index });
    } else if (parens === 0 && character === '{') {
      ends.push({ index, kind: 'selector' });
    } else if (parens === 0 && (character === ';' || character === '}')) {
      ends.push({ index, kind: 'declaration' });
    }
  }

  return ends;
}

/** The index of the `/` that closes the comment opened at `index`, or the line's end. */
function commentEnd(params: { line: string; index: number }): number {
  const close = params.line.indexOf('*/', params.index + 2);

  return close < 0 ? params.line.length : close + 1;
}

/** The index of the `}` that closes the `#{` at `index`, or the line's end. */
function interpolationEnd(params: { line: string; index: number }): number {
  const close = params.line.indexOf('}', params.index);

  return close < 0 ? params.line.length : close;
}

/** The index of the quote that closes the string opened at `index`, or the line's end. */
function skipString(params: { line: string; index: number }): number {
  return params.index + quotedLength({ line: params.line, at: params.index }) - 1;
}

/** The first thing of a statement: a block's end, an at-rule, or a selector or declaration. */
function readStatementStart(cursor: Cursor): void {
  const character = cursor.line.charAt(cursor.at);

  if (character === '}') {
    cursor.depth = Math.max(0, cursor.depth - 1);

    advanceCursor({ cursor, style: 'plain', length: 1 });

    return;
  }

  if (character === '{') {
    cursor.depth += 1;

    advanceCursor({ cursor, style: 'plain', length: 1 });

    return;
  }

  if (character === ';') {
    advanceCursor({ cursor, style: 'plain', length: 1 });

    return;
  }

  if (character === '@') {
    readAtRule(cursor);

    return;
  }

  if (statementKind(cursor) === 'selector') {
    cursor.mode = 'selector';

    readSelector(cursor);

    return;
  }

  readDeclaration(cursor);
}

/** `@media`, `@include`: a keyword, and its prelude is read as a value. `@var:` (Less) is a variable. */
function readAtRule(cursor: Cursor): void {
  const name = matchAt({ cursor, pattern: CSS_AT_RULE });

  cursor.mode = 'value';

  if (name === undefined) {
    advanceCursor({ cursor, style: 'plain', length: 1 });

    return;
  }

  const isVariable = matchAt({ cursor, pattern: CSS_COLON, offset: name.length }) !== undefined;

  advanceCursor({ cursor, style: isVariable ? 'variable' : 'keyword', length: name.length });
}

function readDeclaration(cursor: Cursor): void {
  const name = matchAt({ cursor, pattern: CSS_PROPERTY }) ?? '';
  const isVariable = name.startsWith('--') || name.startsWith('$') || name.startsWith('@');
  let style: CodeStyle = 'property';

  if (name === '') style = 'plain';
  else if (isVariable) style = 'variable';

  cursor.mode = 'value';
  advanceCursor({ cursor, style, length: Math.max(name.length, 1) });
}

/** A selector's punctuation and prefixed names (`{ } ; [ . # % & :`); false when the character is not one. */
function readSelectorMark(cursor: Cursor): boolean {
  const { line, at } = cursor;
  const character = line.charAt(at);

  if (character === '{' || character === '}' || character === ';') endStatement(cursor);
  else if (character === '[') readAttribute(cursor);
  else if (character === '.' || character === '#' || character === '%' || character === '&') {
    readSelectorName({ cursor, prefix: 1 });
  } else if (character === ':') {
    readSelectorName({ cursor, prefix: line.charAt(at + 1) === ':' ? 2 : 1 });
  } else {
    return false;
  }

  return true;
}

function readSelector(cursor: Cursor): void {
  if (readSelectorMark(cursor)) return;

  const character = cursor.line.charAt(cursor.at);
  const variable = matchAt({ cursor, pattern: CSS_VARIABLE });

  if (variable !== undefined) {
    advanceCursor({ cursor, style: 'variable', length: variable.length });

    return;
  }

  const number = matchAt({ cursor, pattern: CSS_NUMBER });

  if (number !== undefined && character >= '0' && character <= '9') {
    advanceCursor({ cursor, style: 'number', length: number.length });

    return;
  }

  const element = matchAt({ cursor, pattern: CSS_IDENT });

  advanceCursor({
    cursor,
    style: element === undefined ? 'plain' : 'tag',
    length: element?.length ?? 1,
  });
}

/** `{` opens a block, `}` closes one, `;` ends a statement; the next thing read starts a statement. */
function endStatement(cursor: Cursor): void {
  const character = cursor.line.charAt(cursor.at);

  if (character === '{') cursor.depth += 1;
  else if (character === '}') cursor.depth = Math.max(0, cursor.depth - 1);

  cursor.mode = 'start';
  advanceCursor({ cursor, style: 'plain', length: 1 });
}

/** `.class`, `#id`, `%placeholder`, `&-suffix`, `:hover`, `::before`: a selector with its name. */
function readSelectorName(params: { cursor: Cursor; prefix: number }): void {
  const { cursor, prefix } = params;
  const name = matchAt({ cursor, pattern: CSS_SELECTOR_NAME, offset: prefix });
  const isAmpersand = cursor.line.charAt(cursor.at) === '&';

  if (name === undefined && !isAmpersand) {
    advanceCursor({ cursor, style: 'plain', length: 1 });

    return;
  }

  advanceCursor({ cursor, style: 'selector', length: prefix + (name?.length ?? 0) });
}

/** `[type="text"]`: the attribute's name, then what is inside up to `]`, strings read as strings. */
function readAttribute(cursor: Cursor): void {
  advanceCursor({ cursor, style: 'plain', length: 1 });

  const name = matchAt({ cursor, pattern: CSS_SELECTOR_NAME });

  if (name !== undefined) advanceCursor({ cursor, style: 'attribute', length: name.length });

  const { line } = cursor;

  while (cursor.at < line.length && line.charAt(cursor.at) !== ']') {
    const character = line.charAt(cursor.at);

    if (character === '"' || character === "'") {
      readString(cursor);
    } else {
      let end = cursor.at;

      while (end < line.length && !'"\']'.includes(line.charAt(end))) end += 1;
      advanceCursor({ cursor, style: 'plain', length: end - cursor.at });
    }
  }

  if (line.charAt(cursor.at) === ']') advanceCursor({ cursor, style: 'plain', length: 1 });
}

/** A declaration's value, or an at-rule's prelude: numbers with units, colours, variables, `!important`, `url()`. */
function readValue(cursor: Cursor): void {
  const { line, at } = cursor;
  const character = line.charAt(at);

  if (character === ';' || character === '}' || character === '{') {
    endStatement(cursor);

    return;
  }

  const candidates = [
    { pattern: CSS_BANG, style: 'keyword' },
    { pattern: CSS_HEX, style: 'number' },
    { pattern: CSS_VARIABLE, style: 'variable' },
    { pattern: CSS_NUMBER, style: 'number' },
  ] as const;

  for (const candidate of candidates) {
    const found = matchAt({ cursor, pattern: candidate.pattern });

    if (found !== undefined) {
      advanceCursor({ cursor, style: candidate.style, length: found.length });

      return;
    }
  }

  const word = matchAt({ cursor, pattern: CSS_IDENT });

  if (word === undefined) {
    advanceCursor({ cursor, style: 'plain', length: 1 });

    return;
  }

  advanceCursor({ cursor, style: 'plain', length: word.length });

  if (word.toLowerCase() === 'url' && line.charAt(cursor.at) === '(') readUrl(cursor);
}

/** After `url`: the `(`, then an unquoted address up to `)` as a string; a quoted one is read as any string. */
function readUrl(cursor: Cursor): void {
  advanceCursor({ cursor, style: 'plain', length: 1 });

  const spaces = matchAt({ cursor, pattern: SPACES }) ?? '';

  advanceCursor({ cursor, style: 'plain', length: spaces.length });

  const first = cursor.line.charAt(cursor.at);

  if (first === '"' || first === "'") return;

  const close = cursor.line.indexOf(')', cursor.at);

  advanceCursor({
    cursor,
    style: 'string',
    length: (close < 0 ? cursor.line.length : close) - cursor.at,
  });
}
