import { PDF_MAX_IMAGE_PIXELS, PDF_MAX_PAGES, PDF_TEXT_MAX_CHARS } from './pdf.constants.js';
import type { PdfWorkerLimits } from './pdf.types.js';

/** The caps a parse is held to: pages, characters (one past the core's cap) and image pixels. */
export function pdfWorkerLimits(): PdfWorkerLimits {
  return {
    maxPages: PDF_MAX_PAGES,
    maxChars: PDF_TEXT_MAX_CHARS + 1,
    maxImagePixels: PDF_MAX_IMAGE_PIXELS,
  };
}
