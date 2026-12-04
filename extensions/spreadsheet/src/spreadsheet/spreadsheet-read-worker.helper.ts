// This file runs as the entry of a worker thread, from source (Node strips the types) and built.
// Node resolves a worker's imports itself, so everything it reaches imports siblings with their real
// `.ts` name (rewritten to `.js` by the build), only types besides, and Node's own modules: no
// package, no `.js` that would not exist from source. Everything it needs arrives in `workerData`.
import { isMainThread, parentPort, workerData } from 'node:worker_threads';
import type { SpreadsheetWorkerInput, SpreadsheetWorkerOutput } from './spreadsheet.types.ts';
import { STRING_TOO_LONG_MESSAGE } from './spreadsheet.constants.ts';
import { workbookText } from './workbook-text.utils.ts';

/** The text of the workbook, or `unreadable`: the verdict on a file that is not one, or whose reading passed a size Node allows. */
export function read(input: SpreadsheetWorkerInput): SpreadsheetWorkerOutput {
  try {
    const text = workbookText({ bytes: input.bytes, limits: input.limits });

    return text === undefined ? { status: 'unreadable' } : { status: 'ok', text };
  } catch (caughtError) {
    // A string past what V8 allows is the file asking for more than a workbook is: a verdict on
    // the file. Any other RangeError (an array buffer that could not be allocated, a stack that
    // overflowed) depends on this attempt, and with everything else is a bug or a bad moment that
    // ends the worker and is told as `failed`, which is not kept.
    if (caughtError instanceof RangeError && caughtError.message === STRING_TOO_LONG_MESSAGE) {
      return { status: 'unreadable' };
    }

    throw caughtError;
  }
}

// Imported on the main thread (a test, a bundler, a tool reading exports) it does nothing.
if (!isMainThread && parentPort) parentPort.postMessage(read(workerData as SpreadsheetWorkerInput));
