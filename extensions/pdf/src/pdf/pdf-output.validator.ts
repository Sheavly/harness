import type { PdfWorkerLimits, PdfWorkerOutput } from './pdf.types.js';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/**
 * What the worker posted, checked once at the boundary: a worker runs a big parser over hostile
 * bytes, so what it says is data to check, not a trusted value. Anything that is not an answer
 * this code knows, or holds more pages than were asked for, is `unreadable`.
 */
export function parseWorkerOutput(params: {
  value: unknown;
  limits: PdfWorkerLimits;
}): PdfWorkerOutput {
  const { value, limits } = params;

  if (!isRecord(value)) return { status: 'unreadable' };

  const { status, totalPages, pages } = value;

  if (status === 'encrypted') return { status: 'encrypted' };

  if (status === 'unreadable') return { status: 'unreadable' };

  const valid =
    status === 'ok' &&
    typeof totalPages === 'number' &&
    Number.isSafeInteger(totalPages) &&
    totalPages >= 0 &&
    Array.isArray(pages) &&
    pages.length <= limits.maxPages &&
    pages.every((page): page is string => typeof page === 'string');

  return valid ? { status: 'ok', totalPages, pages } : { status: 'unreadable' };
}
