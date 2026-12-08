import { fenceRow } from '../markdown/code-gutter.utils.js';
import { escapeCodeLine, highlightCode } from '../markdown/highlight-code.utils.js';
import { createCodePaint } from '../markdown/markdown-theme.utils.js';
import type { SafeText } from '../render/terminal-text.types.js';
import { trustedSafeText } from '../render/terminal-text.utils.js';
import type { Palette } from '../theme/theme.types.js';
import { showLookalikes } from './safe-lines.utils.js';
import {
  CODE_HIGHLIGHT_MARK,
  CODE_NUMBER_RULE,
  CODE_ROWS,
  CODE_WRAP_ROWS,
  MAX_CODE_CHARS,
} from './views.constants.js';

type CodeParams = {
  text: string;
  language: string | undefined;
  startLine: number;
  highlight: readonly { from: number; to: number }[];
  /** The columns a row may take; a wrapped line may take `CODE_WRAP_ROWS` of them. */
  columns: number;
  wrap: boolean;
  palette: Palette;
  noColor: boolean;
};

/** The code's first `CODE_ROWS` lines, line breaks normalised, and how many lines it has in all. */
function firstLines(text: string): { lines: string[]; total: number } {
  const all = text.slice(0, MAX_CODE_CHARS).replace(/\r\n?/g, '\n').split('\n');

  // The views' lookalike layer runs before the chat's escape and the highlighter, so what it
  // shows as a code is plain text to them and their colour codes are never escaped.
  return { lines: all.slice(0, CODE_ROWS).map(showLookalikes), total: all.length };
}

/**
 * The code as rows: a column marking highlighted lines, the line number, a rule, then the
 * highlighted code (each line through the views' lookalike layer, then the chat's escape), each row cut with `…` to the width (a wrapped line to a few
 * rows' worth, which Ink then wraps). The highlighter's own colour codes are the only escapes in
 * a row; under `NO_COLOR` there are none. Only the lines drawn are read, so a long text costs
 * no more than a short one. `more` counts the lines not drawn.
 */
export function codeRows(params: CodeParams): { rows: SafeText[]; more: number } {
  const { text, language, startLine, highlight, columns, wrap, palette, noColor } = params;
  const { lines, total } = firstLines(text);
  const code = noColor
    ? lines.map(escapeCodeLine)
    : highlightCode({ code: lines.join('\n'), lang: language, paint: createCodePaint(palette) });
  const numberWidth = String(startLine + lines.length - 1).length;
  const width = wrap ? columns * CODE_WRAP_ROWS : columns;
  const rows = code.map((line, at) => {
    const number = startLine + at;
    const marked = highlight.some(({ from, to }) => from <= number && number <= to);
    const gutter = `${marked ? CODE_HIGHLIGHT_MARK : ' '}${String(number).padStart(numberWidth)}${CODE_NUMBER_RULE} `;

    // The gutter is digits and marks this module wrote and the code is the highlighter's output
    // (escaped, with only its own colour codes), so the whole row is safe.
    return trustedSafeText(fenceRow({ gutter, code: line, width }));
  });

  return { rows, more: total - lines.length };
}
