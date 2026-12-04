import {
  BLANK_LINES_PATTERN,
  FORGED_MARKER_PATTERN,
  FORGED_MARKER_PREFIX,
  HORIZONTAL_SPACE_PATTERN,
  LINE_END_PATTERN,
  PDF_TEXT_MAX_CHARS,
} from './pdf.constants.js';
import { PDF_NO_TEXT_LINE, renderPageMarker, renderPdfHeader } from './pdf.prompt.js';

/**
 * One page's text made tidy and deterministic: line endings become `\n`, a run of spaces or tabs
 * one space, a line's edges lose their spaces, three or more line breaks become two, and the page
 * is trimmed, and a line that looks like a page marker is indented so the page's own text cannot
 * pass for one of ours. Nothing else: no hyphen is joined and no word reflowed, because a guess that is
 * sometimes wrong would change what the document says.
 */
export function tidyPageText(raw: string): string {
  return raw
    .replace(LINE_END_PATTERN, '\n')
    .replace(HORIZONTAL_SPACE_PATTERN, ' ')
    .split('\n')
    .map((line) => line.trim())
    .join('\n')
    .replace(BLANK_LINES_PATTERN, '\n\n')
    .trim()
    .replace(FORGED_MARKER_PATTERN, `${FORGED_MARKER_PREFIX}$1`);
}

/**
 * The text form of a PDF: a header line with the page count, then each page that has text under a
 * marker line with its number, in page order. Blank pages are left out. A document with no text on
 * any page gives the fixed no-text line alone. The result is at most `PDF_TEXT_MAX_CHARS` + 1
 * characters: the core keeps the first `PDF_TEXT_MAX_CHARS`, and the extra one makes it say it cut.
 */
export function renderPdfText(params: { totalPages: number; pages: readonly string[] }): string {
  const { totalPages, pages } = params;
  const parts: string[] = [];
  let length = 0;

  for (const [index, raw] of pages.entries()) {
    const text = tidyPageText(raw);

    if (text === '') continue;

    const block = `${renderPageMarker({ page: index + 1, totalPages })}\n${text}`;

    parts.push(block);
    length += block.length;

    if (length > PDF_TEXT_MAX_CHARS) break;
  }

  if (parts.length === 0) return PDF_NO_TEXT_LINE;

  const header = renderPdfHeader({ totalPages, readPages: pages.length });

  return [header, ...parts].join('\n').slice(0, PDF_TEXT_MAX_CHARS + 1);
}
