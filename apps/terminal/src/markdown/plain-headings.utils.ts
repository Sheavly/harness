import { closesFence, openingFence } from './fence-lines.utils.js';
import {
  HEADING_LINE,
  SETEXT_MARKS,
  SETEXT_TITLE,
  SETEXT_UNDERLINE,
} from './markdown.constants.js';

/**
 * Markdown whose headings stay written as they are, for a screen with no styling: each heading
 * line (`## Title`, outside a code fence and at the left margin) becomes a paragraph that starts
 * with the same `#`s, so a level is told by how many there are, as in the source, where bold and
 * underline are gone. The library draws a heading as bold text (levels 1 and 2 only differ by
 * an underline) and writes the `#`s itself from level 3, so with no styling levels 1 and 2 would
 * read as body text. A heading inside a list or a quote keeps the library's drawing.
 *
 * A setext heading of one line (`Title` over `=====` or `-----`) becomes `# Title` or `## Title`.
 * Fences follow CommonMark: a backtick fence's info text holds no backtick, so ```` ```a``` b ````
 * is inline code and opens nothing.
 *
 * A blank line follows each, so the text under a heading is its own paragraph and never joins it.
 */
export function keepHeadingMarks(markdown: string): string {
  let fence: string | undefined;
  const lines: string[] = [];

  for (const line of markdown.split('\n')) {
    if (fence !== undefined) {
      if (closesFence({ line, marker: fence })) fence = undefined;
      lines.push(line);
    } else if (openingFence(line) !== undefined) {
      fence = openingFence(line)?.marker;
      lines.push(line);
    } else if (HEADING_LINE.test(line)) {
      // The backslash makes the first `#` a character, so this is a paragraph, not a heading.
      lines.push(`\\${line.trimStart()}`, '');
    } else if (!keepSetextHeading({ line, lines })) {
      lines.push(line);
    }
  }

  return lines.join('\n');
}

/**
 * When `line` underlines the single-line paragraph just written (`Title` over `=====` or `---`),
 * replaces that title with the `#` form (`# Title`, `## Title`) and says so. A title that is part
 * of a longer paragraph, a list, a quote or a table stays as the library draws it.
 */
function keepSetextHeading(params: { line: string; lines: string[] }): boolean {
  const { line, lines } = params;
  const underline = SETEXT_UNDERLINE.exec(line)?.[1];
  const title = lines.at(-1);
  const before = lines.at(-2);

  if (underline === undefined || title === undefined || !SETEXT_TITLE.test(title)) return false;
  if (before !== undefined && before.trim() !== '') return false;

  lines.pop();
  lines.push(`\\${SETEXT_MARKS[underline.charAt(0)] ?? ''} ${title.trim()}`, '');

  return true;
}
