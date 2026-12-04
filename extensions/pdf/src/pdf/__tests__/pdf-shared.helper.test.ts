import { describeSharedRuns } from '@sheavly/worker-pool/testing/shared-runs-suite.fake';
import { pdfFormat } from '../../testing/pdf-format.fake.js';

// One reader for every run of a process, and the PDF's time literals against the core's, through the
// suite every format in the shared pool passes.
describeSharedRuns(pdfFormat);
