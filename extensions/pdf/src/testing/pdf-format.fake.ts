import type { FormatUnderTest } from '@sheavly/worker-pool/testing/format-suite.types';
import { PDF_CALL_BUDGET_MS, PDF_DEADLINE_MS } from '../pdf/pdf.constants.js';
import { PDF_RETRY_LINE } from '../pdf/pdf.prompt.js';
import type { PdfReader } from '../pdf/pdf.types.js';
import { createPdfExtension } from '../pdf/pdf.helper.js';
import { pdfType } from '../pdf/pdf-type.helper.js';
import { buildTestPdf } from './pdf-builder.fake.js';
import { inflatingPdf } from './pdf-hostile.fake.js';
import { runPdf, testPdfReader } from './pdf-reader.fake.js';

/** PDF, as the suites every format parsed in the shared pool must pass see it. */
export const pdfFormat: FormatUnderTest = {
  label: 'PDF',
  typeName: 'pdf.document',
  mediaType: 'application/pdf',
  fileName: 'doc.pdf',
  document: (index) => new Uint8Array(buildTestPdf({ pages: [`document ${String(index)}`] })),
  marker: (index) => `document ${String(index)}`,
  unreadable: {
    bytes: Buffer.from('%PDF-1.7\nthis is not a document\n%%EOF'),
    message: 'Could not read this PDF.',
  },
  retryLine: PDF_RETRY_LINE,
  verdicts: ['encrypted', 'unreadable'],
  okMessage: (text) => `{ status: 'ok', totalPages: 1, pages: [${JSON.stringify(text)}] }`,
  budgets: { deadlineMs: PDF_DEADLINE_MS, callBudgetMs: PDF_CALL_BUDGET_MS },
  readerOver: ({ pool, workerUrl }) => testPdfReader({ pool, workerUrl }),
  extension: ({ reader }) => createPdfExtension({ reader: reader as PdfReader | undefined }),
  type: (reader) => pdfType({ reader: reader as PdfReader }),
  runJob: ({ pool, bytes, signal, deadlineMs }) =>
    runPdf({ pool, bytes, ...(signal && { signal }), settings: { deadlineMs } }),
  costly: () => inflatingPdf(256),
  refused: [
    buildTestPdf({
      pages: ['x'],
      trailerExtra: '/Encrypt 100 0 R',
      extraObjects: ['<< /Filter /Standard >>'],
    }),
    Buffer.from('MZ this is an executable, not a document'),
    buildTestPdf({ pages: ['x'] }).subarray(0, 300),
  ],
};
