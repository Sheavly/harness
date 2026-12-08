import { truncateToWidth } from '@earendil-works/pi-tui';
import { languageFor } from '../markdown/code-languages.utils.js';
import { fenceRow } from '../markdown/code-gutter.utils.js';
import { escapeCodeLine, highlightCode, highlightLine } from '../markdown/highlight-code.utils.js';
import { FENCE_CUT_MARK, FENCE_GAP } from '../markdown/markdown.constants.js';
import { createCodePaint } from '../markdown/markdown-theme.utils.js';
import type { HighlightState } from '../markdown/markdown.types.js';
import type { Palette } from '../theme/theme.types.js';
import type { PreviewCode, SourceLines, StepPreview } from './outputs.types.js';

/** `  12  `: the real number of a line, right-aligned to `digits` and dim, then plain spaces. */
function numberGutter(params: { number: number; digits: number; palette: Palette }): string {
  const { number, digits, palette } = params;

  return `${palette.paint.text.secondary(String(number).padStart(digits))}${FENCE_GAP}`;
}

/**
 * The rows of a file's first lines under its step: each with its real line number and a dim
 * gutter, highlighted by the language its path names, cut to `room` columns with `…`. The lines
 * are read in order, so a comment or a string one line opens colours the next.
 */
function readRows(params: {
  rows: readonly string[];
  source: SourceLines;
  room: number;
  palette: Palette;
}): string[] {
  const { rows, source, room, palette } = params;
  const language = languageFor(source.lang);
  const paint = createCodePaint(palette);
  const digits = String(source.firstLine + rows.length - 1).length;
  let state: HighlightState;

  return rows.map((row, index) => {
    const gutter = numberGutter({ number: source.firstLine + index, digits, palette });

    if (language === undefined) {
      return fenceRow({ gutter, code: escapeCodeLine(row), width: room });
    }

    const painted = highlightLine({ line: row, language, state, paint });

    state = painted.state;

    return fenceRow({ gutter, code: painted.text, width: room });
  });
}

/**
 * A search match's row: the `path:line` dim, then the matched line highlighted by its path's
 * language (as written when the path names none), one row cut to `room` columns with `…`.
 */
function matchRow(params: {
  label: string;
  match: PreviewCode | undefined;
  room: number;
  palette: Palette;
}): string {
  const { label, match, room, palette } = params;
  const dim = palette.paint.text.secondary(label);

  if (match === undefined) return truncateToWidth(dim, room, FENCE_CUT_MARK);

  const language = languageFor(match.lang);
  const text =
    language === undefined
      ? escapeCodeLine(match.text)
      : highlightLine({
          line: match.text,
          language,
          state: undefined,
          paint: createCodePaint(palette),
        }).text;

  return truncateToWidth(`${dim}  ${text}`, room, FENCE_CUT_MARK);
}

/** What `matchRow` and `readRows` draw for a preview that has source: its rows, or `undefined` when it has none. */
export function sourcePreviewRows(params: {
  preview: StepPreview;
  room: number;
  palette: Palette;
}): string[] | undefined {
  const { preview, room, palette } = params;

  if (preview.kind === 'read' && preview.source !== undefined) {
    return readRows({ rows: preview.rows, source: preview.source, room, palette });
  }

  const { matchCode } = preview;

  if (preview.kind !== 'matches' || matchCode === undefined) return undefined;

  return preview.rows.map((label, index) =>
    matchRow({ label, match: matchCode[index], room, palette }),
  );
}

/**
 * Every line of a kept file read as `/output` shows it: numbered from the real number of the
 * first, highlighted over the whole file (so a block comment carries across the lines left out),
 * escaped, one string per line. The text's lines past `count` are the tool's note, not the file's.
 */
export function sourceDetailLines(params: {
  content: string;
  count: number;
  source: SourceLines;
  palette: Palette;
}): string[] {
  const { content, count, source, palette } = params;
  const lines = content
    .split('\n', count)
    .map((line) => (line.endsWith('\r') ? line.slice(0, -1) : line));
  const painted = highlightCode({
    code: lines.join('\n'),
    lang: source.lang,
    paint: createCodePaint(palette),
  });
  const digits = String(source.firstLine + painted.length - 1).length;

  return painted.map(
    (line, index) =>
      `${numberGutter({ number: source.firstLine + index, digits, palette })}${line}`,
  );
}
