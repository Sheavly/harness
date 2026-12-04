import type { FormatUnderTest } from '@sheavly/worker-pool/testing/format-suite.types';
import {
  SPREADSHEET_CALL_BUDGET_MS,
  SPREADSHEET_DEADLINE_MS,
} from '../spreadsheet/spreadsheet.constants.js';
import { SPREADSHEET_RETRY_LINE } from '../spreadsheet/spreadsheet.prompt.js';
import type { SpreadsheetReader } from '../spreadsheet/spreadsheet.types.js';
import { createSpreadsheetExtension } from '../spreadsheet/spreadsheet.helper.js';
import { spreadsheetType } from '../spreadsheet/spreadsheet-type.helper.js';
import { cellSpamWorkbook } from './spreadsheet-hostile.fake.js';
import { runSpreadsheet, testSpreadsheetReader } from './spreadsheet-reader.fake.js';
import { buildTestXlsx } from './xlsx-builder.fake.js';
import { buildTestZip } from './zip-writer.fake.js';

const quarterly = () =>
  buildTestXlsx({
    sheets: [
      {
        name: 'Quarterly',
        rows: [
          ['Region', 'Sales'],
          ['North', 12],
        ],
      },
    ],
  });

/** An Excel workbook, as the suites every format parsed in the shared pool must pass see it. */
export const spreadsheetFormat: FormatUnderTest = {
  label: 'workbook',
  typeName: 'spreadsheet.workbook',
  mediaType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  fileName: 'book.xlsx',
  document: (index) =>
    buildTestXlsx({ sheets: [{ name: 'S', rows: [[`document ${String(index)}`]] }] }),
  marker: (index) => `document ${String(index)}`,
  unreadable: {
    // Passes `inspect` (a zip with the workbook parts) and holds XML the reader refuses.
    bytes: buildTestXlsx({
      sheets: [{ name: 'x', rows: [['a']], head: '<!DOCTYPE d [<!ENTITY e "boom">]>' }],
    }),
    message: 'Could not read this workbook.',
  },
  retryLine: SPREADSHEET_RETRY_LINE,
  verdicts: ['unreadable'],
  okMessage: (text) => `{ status: 'ok', text: ${JSON.stringify(text)} }`,
  budgets: { deadlineMs: SPREADSHEET_DEADLINE_MS, callBudgetMs: SPREADSHEET_CALL_BUDGET_MS },
  readerOver: ({ pool, workerUrl }) => testSpreadsheetReader({ pool, workerUrl }),
  extension: ({ reader }) =>
    createSpreadsheetExtension({ reader: reader as SpreadsheetReader | undefined }),
  type: (reader) => spreadsheetType({ reader: reader as SpreadsheetReader }),
  runJob: ({ pool, bytes, signal, deadlineMs }) =>
    runSpreadsheet({ pool, bytes, ...(signal && { signal }), settings: { deadlineMs } }),
  costly: () => cellSpamWorkbook(1_800_000),
  refused: [
    Buffer.from('this is not a workbook at all'),
    buildTestZip([
      { name: '[Content_Types].xml', data: '<Types/>' },
      { name: 'word/document.xml', data: '<w:document/>' },
    ]),
    quarterly().subarray(0, 300),
  ],
};
