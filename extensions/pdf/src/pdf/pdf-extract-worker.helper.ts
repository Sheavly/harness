// This file runs as the entry of a worker thread, from source (Node strips the types) and built.
// Node resolves a worker's imports itself, so it imports no file of this package, only types
// (erased): everything it needs arrives in `workerData`.
import { isMainThread, parentPort, workerData } from 'node:worker_threads';
import { getDocumentProxy } from 'unpdf';
import type { PdfWorkerInput, PdfWorkerOutput } from './pdf.types.js';

type TextPiece = { str?: unknown; hasEOL?: unknown };

/**
 * The text of one page in the order the document's content stream draws it (what a reader gets by
 * select-all), each piece followed by a line break when the library says its line ends. It stops
 * once `limit` characters are held, so one page cannot fill the worker's memory.
 */
function pageText(params: { items: readonly TextPiece[]; limit: number }): string {
  const { items, limit } = params;
  const parts: string[] = [];
  let length = 0;

  for (const item of items) {
    if (typeof item.str !== 'string') continue;

    const piece = item.hasEOL === true ? `${item.str}\n` : item.str;

    parts.push(piece);
    length += piece.length;

    if (length > limit) break;
  }

  return parts.join('');
}

/**
 * Every option that could reach beyond the bytes is off: no XFA form, no font or CMap or wasm file
 * read from disk or fetched from a URL, no streaming or range requests, and no canvas. The library
 * draws nothing here. This pdf.js has no `isEvalSupported` option and no scripting option: it
 * evaluates no font program (the CVE-2024-4367 route) and runs no document script, which a test
 * checks in the installed bundle.
 */
async function openDocument(input: PdfWorkerInput) {
  return await getDocumentProxy(input.bytes, {
    enableXfa: false,
    useSystemFonts: false,
    disableFontFace: true,
    useWorkerFetch: false,
    disableAutoFetch: true,
    disableStream: true,
    disableRange: true,
    isOffscreenCanvasSupported: false,
    isImageDecoderSupported: false,
    useWasm: false,
    maxImageSize: input.limits.maxImagePixels,
    standardFontDataUrl: undefined,
    cMapUrl: undefined,
    wasmUrl: undefined,
    verbosity: 0,
  });
}

async function extract(input: PdfWorkerInput): Promise<PdfWorkerOutput> {
  const { maxPages, maxChars } = input.limits;
  const document = await openDocument(input);
  const totalPages = document.numPages;
  const pages: string[] = [];
  let length = 0;

  for (let number = 1; number <= Math.min(totalPages, maxPages); number += 1) {
    const page = await document.getPage(number);
    const content = await page.getTextContent();
    // Cut to what is left of the budget, so the parent's check (no page and not all pages together
    // past `maxChars`) holds for an honest worker.
    const remaining = maxChars - length;
    const text = pageText({ items: content.items as TextPiece[], limit: remaining }).slice(
      0,
      remaining,
    );

    page.cleanup();
    pages.push(text);
    length += text.length;

    if (length >= maxChars) break;
  }

  return { status: 'ok', totalPages, pages };
}

/** `encrypted` for the library's password errors, `unreadable` for every other failure. */
function failureOf(caughtError: unknown): PdfWorkerOutput {
  const name = caughtError instanceof Error ? caughtError.name : '';

  return name === 'PasswordException' ? { status: 'encrypted' } : { status: 'unreadable' };
}

async function main(input: PdfWorkerInput): Promise<void> {
  let output: PdfWorkerOutput;

  try {
    output = await extract(input);
  } catch (caughtError) {
    // Nothing the library said leaves the worker: the parent shows a fixed message.
    output = failureOf(caughtError);
  }

  parentPort?.postMessage(output);
}

// Imported on the main thread (a test, a bundler, a tool reading exports) it does nothing.
if (!isMainThread && parentPort) await main(workerData as PdfWorkerInput);
