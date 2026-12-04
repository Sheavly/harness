import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { deflateSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { maxEventLoopDelayMs } from '../../testing/event-loop.fake.js';
import { buildTestPdf } from '../../testing/pdf-builder.fake.js';
import { testPool } from '../../testing/pdf-pool.fake.js';
import type { PdfWorkerPool } from '../pdf-pool.service.js';

const pools: PdfWorkerPool[] = [];
const never = new AbortController().signal;

function poolWith(overrides: Parameters<typeof testPool>[0] = {}) {
  const pool = testPool(overrides);

  pools.push(pool);

  return pool;
}

async function read(params: { pool: PdfWorkerPool; bytes: Uint8Array }) {
  return await params.pool.run({ bytes: params.bytes, signal: never });
}

/** The same file with one piece of its text replaced: offsets are wrong afterwards, as in a damaged file. */
function damage(params: { file: Buffer; from: string | RegExp; to: string }): Uint8Array {
  return Buffer.from(params.file.toString('latin1').replace(params.from, params.to), 'latin1');
}

afterEach(async () => {
  await Promise.all(pools.splice(0).map((pool) => pool.close()));
});

describe('a PDF with active content', () => {
  it('runs none of it: a script that would never end does not stop the parse', async () => {
    const pool = poolWith({ deadlineMs: 4000 });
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

    expect(await read({ pool, bytes })).toEqual({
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
    const bytes = damage({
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
    const prevLoop = damage({
      file,
      from: '/Root 1 0 R',
      to: `/Root 1 0 R /Prev ${String(startxref)}`,
    });
    const treeLoop = damage({ file, from: '/Kids [6 0 R]', to: '/Kids [2 0 R 2 0 R 6 0 R]' });
    const pool = poolWith({ deadlineMs: 4000 });

    for (const bytes of [prevLoop, treeLoop]) {
      const output = await read({ pool, bytes });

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
    const output = await read({ pool: poolWith({ deadlineMs: 4000 }), bytes });

    expect(output.status).not.toBe('timeout');
    expect(pools[0]?.liveWorkers).toBe(0);
  });
});

/**
 * A PDF whose page text is a stream that inflates to `mebibytes` MiB: a few hundred KB of file.
 * Memory: the tests below use 256 MiB, so each holds a worker with up to about 256 MiB of
 * ArrayBuffer (outside its heap limit) plus the test's own 256 MiB buffer for a few seconds; run them
 * on a machine with 1 GiB to spare.
 */
function inflatingPdf(mebibytes: number): Uint8Array {
  const inflated = deflateSync(Buffer.alloc(mebibytes * 1024 * 1024, 0x20)).toString('latin1');
  const file = buildTestPdf({
    pages: ['x'],
    extraObjects: [
      `<< /Length ${String(inflated.length)} /Filter /FlateDecode >>\nstream\n${inflated}\nendstream`,
    ],
  });

  return damage({ file, from: '/Contents 7 0 R', to: '/Contents 100 0 R' });
}

describe('a PDF built to cost a great deal to read', () => {
  it('is ended by an abort mid-parse: the worker is terminated at once, none is left', async () => {
    const pool = poolWith({ deadlineMs: 8000 });
    const controller = new AbortController();
    const bytes = inflatingPdf(256);
    const settled = pool
      .run({ bytes, signal: controller.signal })
      .catch((caughtError: unknown) => caughtError);

    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(pool.liveWorkers).toBe(1);

    const aborted = performance.now();

    controller.abort(new Error('the call ended'));

    expect(await settled).toMatchObject({ message: 'the call ended' });
    expect(performance.now() - aborted).toBeLessThan(5000);
    expect(pool.liveWorkers).toBe(0);
  }, 60_000);

  it('is stopped at the deadline when a stream inflates to hundreds of MiB, the event loop free and no worker left', async () => {
    const bytes = inflatingPdf(256);
    const pool = poolWith({ deadlineMs: 400 });
    const started = performance.now();
    const reading = read({ pool, bytes });
    // The loop's own delay, not the wall clock: a loaded machine slows both threads, a held loop
    // would show seconds.
    const stall = await maxEventLoopDelayMs(reading);
    const output = await reading;

    // Generous (about 25 times the deadline): the point is that it ends, not how fast.
    expect(performance.now() - started).toBeLessThan(10_000);
    expect(stall).toBeLessThan(1000);
    expect(pool.liveWorkers).toBe(0);
    // Stopped by the deadline, or read fast on a quick machine: what matters is that it ended in time.
    expect(output.status).not.toBe('encrypted');
  }, 60_000);
});
