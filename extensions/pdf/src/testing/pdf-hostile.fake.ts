import { deflateSync } from 'node:zlib';
import { buildTestPdf } from './pdf-builder.fake.js';

/** The same file with one piece of its text replaced: offsets are wrong afterwards, as in a damaged file. */
export function damagePdf(params: { file: Buffer; from: string | RegExp; to: string }): Uint8Array {
  return Buffer.from(params.file.toString('latin1').replace(params.from, params.to), 'latin1');
}

/**
 * A PDF whose page text is a stream that inflates to `mebibytes` MiB: a few hundred KB of file.
 * Memory: the tests that use 256 MiB hold a worker with up to about 256 MiB of ArrayBuffer (outside
 * its heap limit) plus the test's own 256 MiB buffer for a few seconds; run them on a machine with
 * 1 GiB to spare.
 */
export function inflatingPdf(mebibytes: number): Uint8Array {
  const inflated = deflateSync(Buffer.alloc(mebibytes * 1024 * 1024, 0x20)).toString('latin1');
  const file = buildTestPdf({
    pages: ['x'],
    extraObjects: [
      `<< /Length ${String(inflated.length)} /Filter /FlateDecode >>\nstream\n${inflated}\nendstream`,
    ],
  });

  return damagePdf({ file, from: '/Contents 7 0 R', to: '/Contents 100 0 R' });
}
