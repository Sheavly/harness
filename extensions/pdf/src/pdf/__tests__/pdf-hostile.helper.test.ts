import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { describeCostlyReads } from '@sheavly/worker-pool/testing/costly-suite.fake';
import { useTrackedPools } from '@sheavly/worker-pool/testing/tracked-pools.fake';
import { testWorkerPool } from '@sheavly/worker-pool/testing/worker-pool.fake';
import type { WorkerPool } from '@sheavly/worker-pool/worker-pool/worker-pool.service';
import { buildTestPdf } from '../../testing/pdf-builder.fake.js';
import { pdfFormat } from '../../testing/pdf-format.fake.js';
import { damagePdf } from '../../testing/pdf-hostile.fake.js';
import { runPdf } from '../../testing/pdf-reader.fake.js';

const track = useTrackedPools();

function poolWith() {
  return track(testWorkerPool());
}

/** What the worker answers for `bytes`, under the production deadline unless `deadlineMs` says less. */
async function read(params: { pool: WorkerPool; bytes: Uint8Array; deadlineMs?: number }) {
  const { pool, bytes, deadlineMs } = params;

  return await runPdf({ pool, bytes, settings: { deadlineMs } });
}

describe('a PDF with active content', () => {
  it('runs none of it: a script that would never end does not stop the parse', async () => {
    const pool = poolWith();
    const bytes = buildTestPdf({
      pages: ['safe text'],
      catalogExtra:
        '/OpenAction 100 0 R /Names << /JavaScript << /Names [(a) 101 0 R] >> >> /AA << /WC 101 0 R >>',
      pageExtra: '/AA << /O 101 0 R /C 102 0 R >>',
      extraObjects: [
        '<< /S /JavaScript /JS (while (true) {}) >>',
        '<< /S /JavaScript /JS (app.launchURL("http://127.0.0.1:1/");while (true) {}) >>',
        '<< /S /Launch /F (calc.exe) /Win << /F (cmd.exe) >> >>',
      ],
    });

    expect(await read({ pool, bytes, deadlineMs: 4000 })).toEqual({
      status: 'ok',
      totalPages: 1,
      pages: ['safe text'],
    });
  });

  it('asks for no network: a URI action, a URL file specification and a remote font are never fetched', async () => {
    const requests: string[] = [];
    const server = createServer((request, response) => {
      requests.push(request.url ?? '');
      response.end('x');
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

    const origin = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
    const pool = poolWith();
    const bytes = buildTestPdf({
      pages: ['offline text'],
      catalogExtra: `/OpenAction << /S /URI /URI (${origin}/open) >> /Names << /EmbeddedFiles << /Names [(f) 100 0 R] >> >>`,
      pageExtra: `/Annots [101 0 R]`,
      extraObjects: [
        `<< /Type /Filespec /FS /URL /F (${origin}/embedded) >>`,
        `<< /Type /Annot /Subtype /Link /Rect [0 0 600 700] /A << /S /URI /URI (${origin}/link) >> >>`,
        `<< /Type /Font /Subtype /Type1 /BaseFont /Remote /FontDescriptor << /Type /FontDescriptor /FontName /Remote /FontFile << /FS /URL /F (${origin}/font) >> >> >>`,
      ],
    });

    try {
      expect(await read({ pool, bytes })).toMatchObject({ status: 'ok', pages: ['offline text'] });
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(requests).toEqual([]);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('opens the library with every option that could reach beyond the bytes switched off', async () => {
    const { readFile } = await import('node:fs/promises');
    const source = await readFile(
      new URL('../pdf-extract-worker.helper.ts', import.meta.url),
      'utf8',
    );

    for (const option of [
      'enableXfa: false',
      'useSystemFonts: false',
      'disableFontFace: true',
      'useWorkerFetch: false',
      'disableAutoFetch: true',
      'disableStream: true',
      'disableRange: true',
      'useWasm: false',
      'standardFontDataUrl: undefined',
      'cMapUrl: undefined',
      'wasmUrl: undefined',
    ]) {
      expect(source).toContain(option);
    }

    expect(source).not.toMatch(/enableScripting|isEvalSupported: true|disableWorker|cMapUrl: '/u);
  });

  it('is built on a pdf.js that evaluates no code of its own: no `eval` and no `new Function` in the bundle', async () => {
    // CVE-2024-4367 was arbitrary JavaScript through a font program evaluated by pdf.js. The
    // version in use has no such option; this fails if an upgrade brings dynamic evaluation back.
    const { readFile } = await import('node:fs/promises');
    const { fileURLToPath } = await import('node:url');
    const bundle = await readFile(fileURLToPath(import.meta.resolve('unpdf/pdfjs')), 'utf8');

    expect(bundle).not.toMatch(/\bnew Function\b|(?<![.\w])eval\s*\(|isEvalSupported/u);
  });
});

describe('a PDF that lies about its structure', () => {
  it('survives an enormous page count in the page tree: it reads the pages that exist', async () => {
    const bytes = buildTestPdf({ pages: ['one'], claimedCount: 2_000_000_000 });

    expect(await read({ pool: poolWith(), bytes })).toEqual({
      status: 'ok',
      totalPages: 1,
      pages: ['one'],
    });
  });

  it('survives a stream whose length is a lie', async () => {
    const bytes = damagePdf({
      file: buildTestPdf({ pages: ['lies'] }),
      from: /\/Length \d+/u,
      to: '/Length 999999999',
    });
    const output = await read({ pool: poolWith(), bytes });

    expect(output.status === 'ok' || output.status === 'unreadable').toBe(true);
  });

  it('ends a cross-reference table that points back at itself, and a page tree that contains itself', async () => {
    const file = buildTestPdf({ pages: ['loop'] });
    const startxref = Number(/startxref\n(\d+)/u.exec(file.toString('latin1'))?.[1]);
    const prevLoop = damagePdf({
      file,
      from: '/Root 1 0 R',
      to: `/Root 1 0 R /Prev ${String(startxref)}`,
    });
    const treeLoop = damagePdf({ file, from: '/Kids [6 0 R]', to: '/Kids [2 0 R 2 0 R 6 0 R]' });
    const pool = poolWith();

    for (const bytes of [prevLoop, treeLoop]) {
      const output = await read({ pool, bytes, deadlineMs: 4000 });

      expect(output.status).not.toBe('timeout');
    }
  });

  it('survives objects nested 200,000 deep', async () => {
    const deep = '['.repeat(200_000) + ']'.repeat(200_000);
    const bytes = buildTestPdf({
      pages: ['deep'],
      catalogExtra: '/X 100 0 R',
      extraObjects: [deep],
    });
    const pool = poolWith();
    const output = await read({ pool, bytes, deadlineMs: 4000 });

    expect(output.status).not.toBe('timeout');
    expect(pool.liveWorkers).toBe(0);
  });
});

// A stream that inflates to 256 MiB (`inflatingPdf`): an abort mid-parse terminates the worker, and
// the deadline ends the read with the event loop free.
describeCostlyReads(pdfFormat);
