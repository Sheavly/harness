import type { SpreadsheetLimits, SpreadsheetWorkerOutput } from './spreadsheet.types.js';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/**
 * What the worker posted, checked once at the boundary: a worker runs a reader over hostile bytes,
 * so what it says is data to check, not a trusted value. The reader's own verdict (`unreadable`) is
 * taken as it is. A text is taken only when it is a string of at most `limits.maxChars` characters.
 * Anything else is `failed`: a worker that says what it should not is no verdict on the file, so
 * it is not kept.
 */
export function parseWorkerOutput(params: {
  value: unknown;
  limits: SpreadsheetLimits;
}): SpreadsheetWorkerOutput {
  const { value, limits } = params;

  if (!isRecord(value)) return { status: 'failed' };

  const { status, text } = value;

  if (status === 'unreadable') return { status: 'unreadable' };

  const valid = status === 'ok' && typeof text === 'string' && text.length <= limits.maxChars;

  return valid ? { status: 'ok', text } : { status: 'failed' };
}
