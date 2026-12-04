import { describeReaderKeeps } from '@sheavly/worker-pool/testing/reader-suite.fake';
import { describe, expect, it, vi } from 'vitest';
import { useTrackedPools } from '@sheavly/worker-pool/testing/tracked-pools.fake';
import { testWorkerPool } from '@sheavly/worker-pool/testing/worker-pool.fake';
import { pdfFormat } from '../../testing/pdf-format.fake.js';
import { testPdfReader } from '../../testing/pdf-reader.fake.js';
import { PDF_CACHE_TIMEOUT_MS } from '../pdf.constants.js';
import { newPdfReader } from '../pdf-reader.helper.js';

// What the reader keeps of a PDF read (the parser's verdicts `encrypted` and `unreadable`, never a
// deadline or a crash), through the suite every format in the shared pool passes.
describeReaderKeeps(pdfFormat);

describe('the PDF reader’s memory of a deadline', () => {
  const input = pdfFormat.document(1);
  const signal = new AbortController().signal;
  const track = useTrackedPools();

  it('answers a PDF that hit its deadline again without a worker, once opted in', async () => {
    const { reader, pool } = testPdfReader({ cacheTimeoutMs: PDF_CACHE_TIMEOUT_MS });
    const run = vi.spyOn(pool, 'run').mockResolvedValue({ status: 'timeout' });

    expect(await reader.read({ key: 'a', input, signal })).toEqual({ retry: true });
    expect(await reader.read({ key: 'a', input, signal })).toEqual({ retry: true });
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('opts in by default, as production builds it', async () => {
    const pool = track(testWorkerPool());
    const run = vi.spyOn(pool, 'run').mockResolvedValue({ status: 'timeout' });
    const reader = newPdfReader({ pool });

    await reader.read({ key: 'a', input, signal });
    await reader.read({ key: 'a', input, signal });

    expect(run).toHaveBeenCalledTimes(1);
  });

  it('is off for 0', async () => {
    const { reader, pool } = testPdfReader({ cacheTimeoutMs: 0 });
    const run = vi.spyOn(pool, 'run').mockResolvedValue({ status: 'timeout' });

    await reader.read({ key: 'a', input, signal });
    await reader.read({ key: 'a', input, signal });

    expect(run).toHaveBeenCalledTimes(2);
  });
});
