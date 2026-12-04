import type { PdfWorkerLimits, PdfWorkerOutput } from './pdf.types.js';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** `pages` as a list of texts when it is at most `limits.maxPages` of them, none and not all together past `limits.maxChars`. */
function pagesWithinLimits(params: {
  pages: unknown;
  limits: PdfWorkerLimits;
}): string[] | undefined {
  const { pages, limits } = params;

  if (!Array.isArray(pages) || pages.length > limits.maxPages) return undefined;

  const texts: string[] = [];
  let total = 0;

  for (const page of pages as unknown[]) {
    if (typeof page !== 'string' || page.length > limits.maxChars) return undefined;

    total += page.length;
    texts.push(page);
  }

  return total <= limits.maxChars ? texts : undefined;
}

/**
 * What the worker posted, checked once at the boundary: a worker runs a big parser over hostile
 * bytes, so what it says is data to check, not a trusted value. The parser's own verdicts
 * (`encrypted`, `unreadable`) are taken as they are. Anything else that is not a well-formed
 * answer within the caps (a page count that is not a positive integer or is less than the pages
 * sent, more pages or more characters than were asked for) is `failed`: a worker that says what
 * it should not is no verdict on the file, so it is not kept.
 */
export function parseWorkerOutput(params: {
  value: unknown;
  limits: PdfWorkerLimits;
}): PdfWorkerOutput {
  const { value, limits } = params;

  if (!isRecord(value)) return { status: 'failed' };

  const { status, totalPages, pages } = value;

  if (status === 'encrypted') return { status: 'encrypted' };

  if (status === 'unreadable') return { status: 'unreadable' };

  const checked = pagesWithinLimits({ pages, limits });
  const valid =
    status === 'ok' &&
    typeof totalPages === 'number' &&
    Number.isSafeInteger(totalPages) &&
    totalPages >= 1 &&
    checked !== undefined &&
    totalPages >= checked.length;

  return valid ? { status: 'ok', totalPages, pages: checked } : { status: 'failed' };
}
