import { describeReaderKeeps } from '@sheavly/worker-pool/testing/reader-suite.fake';
import { pdfFormat } from '../../testing/pdf-format.fake.js';

// What the reader keeps of a PDF read (the parser's verdicts `encrypted` and `unreadable`, never a
// deadline or a crash), through the suite every format in the shared pool passes.
describeReaderKeeps(pdfFormat);
