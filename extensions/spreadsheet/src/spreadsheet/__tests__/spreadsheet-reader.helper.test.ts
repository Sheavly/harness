import { describeReaderKeeps } from '@sheavly/worker-pool/testing/reader-suite.fake';
import { spreadsheetFormat } from '../../testing/spreadsheet-format.fake.js';

// What the reader keeps of a workbook read (the reader's verdict `unreadable`, never a deadline or a
// crash), through the suite every format in the shared pool passes.
describeReaderKeeps(spreadsheetFormat);
