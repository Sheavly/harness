import { plainTerminalText } from '../render/terminal-text.utils.js';
import { languageFor } from './code-languages.utils.js';
import { HIGHLIGHT_BLOCK_MAX, HIGHLIGHT_LINE_MAX } from './highlight.constants.js';
import { CODE_TAB } from './markdown.constants.js';
import type {
  CodeEmit,
  CodeLanguage,
  CodePaint,
  CodeStyle,
  HighlightedLine,
  HighlightState,
} from './markdown.types.js';
import { scanCss } from './scan-css.utils.js';
import { scanGeneric } from './scan-generic.utils.js';
import { scanScript } from './scan-script.utils.js';

/**
 * Code text as it is drawn: a control character, an escape, a C1 or bidi control is shown as its
 * `\u…` code, a lone surrogate is replaced, a tab is two spaces. Highlighting reads this text,
 * never the raw one, so no token can carry a terminal sequence; escaping twice changes nothing.
 */
export function escapeCodeLine(line: string): string {
  return plainTerminalText(line.toWellFormed()).replaceAll('\t', CODE_TAB);
}

/**
 * Paints one line of code and says where the next one starts, so a comment, a string or a template
 * that goes on over several lines keeps its colour. The line is escaped first (`escapeCodeLine`),
 * and only its first `HIGHLIGHT_LINE_MAX` units are read: the rest is drawn as it is. It reads
 * tokens, not grammar: good enough to tell keywords, strings, numbers, comments and the like
 * apart, and it never changes the text.
 */
export function highlightLine(params: {
  line: string;
  language: CodeLanguage;
  state: HighlightState;
  paint: CodePaint;
}): HighlightedLine {
  const { language, state, paint } = params;
  const escaped = escapeCodeLine(params.line);
  const cut = readableLength(escaped);
  const painter = createPainter(paint);
  const after = scanLine({
    line: escaped.slice(0, cut),
    language,
    state,
    emit: painter.emit,
  });

  painter.emit('plain', escaped.slice(cut));

  return { text: painter.finish(), state: after };
}

/**
 * The lines of `code` painted as `lang`, escaped; untagged or unknown languages are only escaped.
 * Lines past the first `HIGHLIGHT_BLOCK_MAX` characters of the block are not read for colour.
 */
export function highlightCode(params: {
  code: string;
  lang: string | undefined;
  paint: CodePaint;
}): string[] {
  const { code, lang, paint } = params;
  const language = languageFor(lang);
  let state: HighlightState;
  let seen = 0;

  return code.split('\n').map((line) => {
    seen += line.length;

    if (language === undefined || seen > HIGHLIGHT_BLOCK_MAX) return escapeCodeLine(line);

    const highlighted = highlightLine({ line, language, state, paint });

    state = highlighted.state;

    return highlighted.text;
  });
}

function scanLine(params: {
  line: string;
  language: CodeLanguage;
  state: HighlightState;
  emit: CodeEmit;
}): HighlightState {
  if (params.language.family === 'script') return scanScript(params);
  if (params.language.family === 'css') return scanCss(params);

  return scanGeneric(params);
}

/** How much of `line` is read: `HIGHLIGHT_LINE_MAX` units, less one that would split a surrogate pair. */
function readableLength(line: string): number {
  if (line.length <= HIGHLIGHT_LINE_MAX) return line.length;

  const last = line.charCodeAt(HIGHLIGHT_LINE_MAX - 1);
  const splitsPair = last >= 0xd800 && last <= 0xdbff;

  return splitsPair ? HIGHLIGHT_LINE_MAX - 1 : HIGHLIGHT_LINE_MAX;
}

/** Collects what a scan gives, painting each styled piece; neighbours of one class join into one. */
function createPainter(paint: CodePaint): { emit: CodeEmit; finish: () => string } {
  let text = '';
  let run = '';
  let style: CodeStyle = 'plain';

  const flush = () => {
    if (run !== '') text += style === 'plain' ? run : paint[style](run);
    run = '';
  };

  return {
    emit: (next, piece) => {
      if (piece === '') return;

      if (next !== style) {
        flush();
        style = next;
      }

      run += piece;
    },
    finish: () => {
      flush();

      return text;
    },
  };
}
