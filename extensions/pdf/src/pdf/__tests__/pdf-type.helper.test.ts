import { afterEach, describe, expect, it, vi } from 'vitest';
import { AttachmentError } from '@sheavly/core/errors/attachment.errors';
import { buildTestPdf } from '../../testing/pdf-builder.fake.js';
import { testPool } from '../../testing/pdf-pool.fake.js';
import { PdfTextCache } from '../pdf-cache.service.js';
import type { PdfWorkerPool } from '../pdf-pool.service.js';
import { PdfReader } from '../pdf-reader.service.js';
import { pdfType } from '../pdf-type.helper.js';

const pools: PdfWorkerPool[] = [];

function typeWith(params: { pool?: PdfWorkerPool } = {}) {
  const pool = params.pool ?? testPool();
  const cache = new PdfTextCache({ maxEntries: 4, maxChars: 1_000_000 });

  pools.push(pool);

  return { pool, cache, type: pdfType({ reader: new PdfReader({ pool, cache }) }) };
}

async function textOf(params: {
  type: ReturnType<typeof pdfType>;
  bytes: Uint8Array;
  name?: string;
  signal?: AbortSignal;
}) {
  const { type, bytes, name, signal = new AbortController().signal } = params;

  return await type.toText?.({ bytes, mediaType: 'application/pdf', name, signal });
}

afterEach(async () => {
  await Promise.all(pools.splice(0).map((pool) => pool.close()));
});

describe('the PDF type', () => {
  it('takes application/pdf under its own name', () => {
    const { type } = typeWith();

    expect(type.name).toBe('pdf.document');
    expect(type.mediaTypes).toEqual(['application/pdf']);
  });

  it('gives the text page by page, each under a marker, after the page count', async () => {
    const { type } = typeWith();
    const bytes = buildTestPdf({ pages: ['First page\nsecond line', 'Page two'] });

    expect(await textOf({ type, bytes })).toBe(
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

  it('gives the fixed no-text message for a PDF whose pages draw no text', async () => {
    const { type } = typeWith();

    expect(await textOf({ type, bytes: buildTestPdf({ pages: ['', ''] }) })).toBe(
      'This PDF has no extractable text (it may be scanned images); no OCR is available.',
    );
  });

  it('reads only the first pages of a very long document, quickly, and says so', async () => {
    const { type } = typeWith();
    const bytes = buildTestPdf({
      pages: Array.from({ length: 10_000 }, (_unused, index) => `page ${String(index + 1)} text`),
    });
    const started = performance.now();
    const text = (await textOf({ type, bytes })) ?? '';

    expect(performance.now() - started).toBeLessThan(5000);
    expect(text.split('\n')[0]).toBe('PDF, page count: 10000; only the first 200 were read.');
    expect(text).toContain('--- page 200 of 10000 ---\npage 200 text');
    expect(text).not.toContain('page 201 text');
  });
});

describe('the cache', () => {
  it('parses a PDF once however many model calls present it, keyed by the bytes and not the name', async () => {
    const { type, pool } = typeWith();
    const run = vi.spyOn(pool, 'run');
    const bytes = buildTestPdf({ pages: ['same'] });

    const first = await textOf({ type, bytes, name: 'a.pdf' });
    const second = await textOf({ type, bytes: Uint8Array.from(bytes), name: 'b.pdf' });

    expect(second).toBe(first);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('parses different bytes again, even with the same name', async () => {
    const { type, pool } = typeWith();
    const run = vi.spyOn(pool, 'run');

    await textOf({ type, bytes: buildTestPdf({ pages: ['one'] }), name: 'x.pdf' });
    await textOf({ type, bytes: buildTestPdf({ pages: ['two'] }), name: 'x.pdf' });

    expect(run).toHaveBeenCalledTimes(2);
  });

  it('keeps a failure too, so an unreadable file costs one parse and not one per call', async () => {
    const { type, pool } = typeWith();
    const run = vi.spyOn(pool, 'run');
    const bytes = Buffer.from('%PDF-1.7\nthis is not a document\n%%EOF');

    await expect(textOf({ type, bytes })).rejects.toThrow('Could not read this PDF.');
    await expect(textOf({ type, bytes })).rejects.toThrow('Could not read this PDF.');
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('does not keep an abort: the next call parses the file', async () => {
    const { type, pool } = typeWith();
    const run = vi.spyOn(pool, 'run');
    const bytes = buildTestPdf({ pages: ['again'] });
    const controller = new AbortController();

    controller.abort(new Error('stopped'));

    await expect(textOf({ type, bytes, signal: controller.signal })).rejects.toThrow('stopped');
    expect(await textOf({ type, bytes })).toContain('again');
    expect(run).toHaveBeenCalledTimes(1);
  });
});

describe('a PDF that passes inspect but cannot be read', () => {
  it('fails with the fixed message and nothing the library said, no path and no stack', async () => {
    const { type } = typeWith();
    const damaged = buildTestPdf({ pages: ['x'] })
      .toString('latin1')
      .replace('/Root 1 0 R', '/Root 99 0 R');
    const failure = await textOf({ type, bytes: Buffer.from(damaged, 'latin1') }).catch(
      (caughtError: unknown) => caughtError,
    );

    expect(failure).toBeInstanceOf(AttachmentError);
    expect(failure).toMatchObject({
      reason: 'invalid_attachment',
      message: 'Could not read this PDF.',
    });
    expect(String((failure as Error).stack)).not.toMatch(/unpdf|pdfjs|worker_threads/u);
    expect((failure as AttachmentError).cause).toBeUndefined();
  });
});
