import { describe, expect, it } from 'vitest';
import { describeTypeBehaviour } from '@sheavly/worker-pool/testing/reader-suite.fake';
import { useTrackedPools } from '@sheavly/worker-pool/testing/tracked-pools.fake';
import { testWorkerPool } from '@sheavly/worker-pool/testing/worker-pool.fake';
import { pdfFormat } from '../../testing/pdf-format.fake.js';
import { buildTestPdf } from '../../testing/pdf-builder.fake.js';
import { testPdfReader } from '../../testing/pdf-reader.fake.js';
import { pdfType } from '../pdf-type.helper.js';

const track = useTrackedPools();

function typeWith() {
  return pdfType({ reader: testPdfReader({ pool: track(testWorkerPool()) }).reader });
}

async function textOf(bytes: Uint8Array) {
  return await typeWith().toText?.({
    bytes,
    mediaType: 'application/pdf',
    signal: new AbortController().signal,
  });
}

describe('the text of a PDF', () => {
  it('is the text page by page, each under a marker, after the page count', async () => {
    const bytes = buildTestPdf({ pages: ['First page\nsecond line', 'Page two'] });

    expect(await textOf(bytes)).toBe(
      [
        'PDF, page count: 2.',
        '--- page 1 of 2 ---',
        'First page',
        'second line',
        '--- page 2 of 2 ---',
        'Page two',
      ].join('\n'),
    );
  });

  it('is the fixed no-text message for a PDF whose pages draw no text', async () => {
    expect(await textOf(buildTestPdf({ pages: ['', ''] }))).toBe(
      'This PDF has no extractable text (it may be scanned images); no OCR is available.',
    );
  });

  it('is the first pages of a very long document, quickly, and says so', async () => {
    const bytes = buildTestPdf({
      pages: Array.from({ length: 10_000 }, (_unused, index) => `page ${String(index + 1)} text`),
    });
    const started = performance.now();
    const text = (await textOf(bytes)) ?? '';

    expect(performance.now() - started).toBeLessThan(5000);
    expect(text.split('\n')[0]).toBe('PDF, page count: 10000; only the first 200 were read.');
    expect(text).toContain('--- page 200 of 10000 ---\npage 200 text');
    expect(text).not.toContain('page 201 text');
  });
});

describeTypeBehaviour(pdfFormat);
