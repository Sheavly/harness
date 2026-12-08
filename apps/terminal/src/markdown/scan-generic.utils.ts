import { COMMENT_GLUE, GENERIC_NUMBER, GENERIC_WORD, KEY_FOLLOWER } from './highlight.constants.js';
import type { CodeEmit, CodeLanguage, CodeStyle, HighlightState } from './markdown.types.js';

type TextState = Extract<NonNullable<HighlightState>, { kind: 'text' }>;

type GenericToken = {
  style: CodeStyle;
  length: number;
  /** Where the text after this token starts: open when the token ran off the end of a line. */
  state: TextState | undefined;
};

/**
 * Reads one line of a language with comments, strings, numbers and keywords and nothing else
 * (JSON, shell, Python, Go, Rust), giving each piece to `emit` in order. A token is at least one
 * character, so the scan ends; the text is never changed. Returns where the next line starts, so a
 * comment or a string that goes on over several lines keeps its colour.
 */
export function scanGeneric(params: {
  line: string;
  state: HighlightState;
  language: CodeLanguage;
  emit: CodeEmit;
}): HighlightState {
  const { line, language, emit } = params;
  let state = params.state?.kind === 'text' ? params.state : undefined;
  let at = 0;

  while (at < line.length) {
    const token =
      state === undefined
        ? readCode({ line, at, language })
        : readUntil({ line, at, from: at, state, carries: true });

    emit(token.style, line.slice(at, at + token.length));
    at += token.length;
    state = token.state;
  }

  return state;
}

/** The token that starts at `at`, outside any comment or string carried from an earlier line. */
function readCode(params: { line: string; at: number; language: CodeLanguage }): GenericToken {
  const { line, at, language } = params;

  if (startsLineComment({ line, at, marker: language.lineComment })) {
    return { style: 'comment', length: line.length - at, state: undefined };
  }

  if (language.blockComments && line.startsWith('/*', at)) {
    return readUntil({
      line,
      at,
      from: at + 2,
      state: { kind: 'text', style: 'comment', end: '*/' },
      carries: true,
    });
  }

  const opener = language.strings.find((marker) => line.startsWith(marker, at));

  if (opener === undefined) return readWord({ line, at, language });

  const string = readUntil({
    line,
    at,
    from: at + opener.length,
    state: { kind: 'text', style: 'string', end: opener },
    carries: language.multilineStrings.includes(opener),
  });

  return language.keyStrings &&
    string.state === undefined &&
    isKey({ line, end: at + string.length })
    ? { ...string, style: 'property' }
    : string;
}

function isKey(params: { line: string; end: number }): boolean {
  KEY_FOLLOWER.lastIndex = params.end;

  return KEY_FOLLOWER.test(params.line);
}

/** A marker counts as a comment unless it is glued to a word, `:` or `$` (`https://`, `$#`). */
function startsLineComment(params: {
  line: string;
  at: number;
  marker: string | undefined;
}): boolean {
  const { line, at, marker } = params;

  return (
    marker !== undefined && line.startsWith(marker, at) && !COMMENT_GLUE.test(line.charAt(at - 1))
  );
}

/**
 * The text from `at` up to where `state` ends, or to the end of the line. `carries` says whether
 * an unfinished one goes on to the next line: a single-line string stops at the end of its line.
 */
function readUntil(params: {
  line: string;
  at: number;
  from: number;
  state: TextState;
  carries: boolean;
}): GenericToken {
  const { line, at, from, state, carries } = params;
  const stop = findEnd({ line, from, state });

  if (stop === undefined) {
    return { style: state.style, length: line.length - at, state: carries ? state : undefined };
  }

  return { style: state.style, length: stop - at, state: undefined };
}

/** Where `state` ends in `line` from `from` on, past its closing text; strings skip `\` escapes. */
function findEnd(params: { line: string; from: number; state: TextState }): number | undefined {
  const { line, from, state } = params;

  if (state.style === 'comment') {
    const found = line.indexOf(state.end, from);

    return found < 0 ? undefined : found + state.end.length;
  }

  for (let index = from; index < line.length; index++) {
    if (line.charAt(index) === '\\') index++;
    else if (line.startsWith(state.end, index)) return index + state.end.length;
  }

  return undefined;
}

function readWord(params: { line: string; at: number; language: CodeLanguage }): GenericToken {
  const { line, at, language } = params;

  GENERIC_NUMBER.lastIndex = at;

  const number = GENERIC_NUMBER.exec(line)?.[0];

  if (number !== undefined) return { style: 'number', length: number.length, state: undefined };

  GENERIC_WORD.lastIndex = at;

  const word = GENERIC_WORD.exec(line)?.[0];

  if (word === undefined) return { style: 'plain', length: 1, state: undefined };

  return {
    style: language.keywords.has(word) ? 'keyword' : 'plain',
    length: word.length,
    state: undefined,
  };
}
