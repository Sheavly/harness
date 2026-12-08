import {
  HEADING_LINE,
  SETEXT_TITLE,
  SETEXT_UNDERLINE,
  TABLE_DELIMITER,
  THEMATIC_BREAK,
} from './markdown.constants.js';

/**
 * Whether a block (its lines, none blank, and not a code fence) opens with a row the agent's
 * marker can stand before: a paragraph of plain prose, or a heading (`#`s, or a title over `===`
 * or `---`). A heading is one row, so the marker cannot leave rows apart from each other, and a
 * heading that wraps continues at column 0 like prose. A list, quote, table, rule, indented code
 * or HTML has rows that must stay aligned and gets no marker. It reads the block's source, as
 * `SETEXT_TITLE` does, because the renderer returns rows with no record of the kind of block each
 * came from. A setext heading and a table written without outer pipes both start like prose, so
 * the second line settles them.
 */
export function startsWithMarkableRow(lines: string[]): boolean {
  const [first = '', second = ''] = lines;

  if (HEADING_LINE.test(first)) return true;
  if (!SETEXT_TITLE.test(first) || THEMATIC_BREAK.test(first)) return false;

  return SETEXT_UNDERLINE.test(second) || !TABLE_DELIMITER.test(second);
}
