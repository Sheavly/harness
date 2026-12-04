/**
 * What the model reads when a PDF has pages but no text in them (scans): a fixed line, nothing
 * else of the file.
 * @system-prompt-review
 */
export const PDF_NO_TEXT_LINE =
  'This PDF has no extractable text (it may be scanned images); no OCR is available.';

/**
 * The first line of a PDF's text: how many pages it has and, when only the first ones were read,
 * how many.
 * @system-prompt-review
 */
export function renderPdfHeader(params: { totalPages: number; readPages: number }): string {
  const { totalPages, readPages } = params;

  if (readPages >= totalPages) return `PDF, page count: ${String(totalPages)}.`;

  return `PDF, page count: ${String(totalPages)}; only the first ${String(readPages)} were read.`;
}

/**
 * The line before the text of one page.
 * @system-prompt-review
 */
export function renderPageMarker(params: { page: number; totalPages: number }): string {
  const { page, totalPages } = params;

  return `--- page ${String(page)} of ${String(totalPages)} ---`;
}
