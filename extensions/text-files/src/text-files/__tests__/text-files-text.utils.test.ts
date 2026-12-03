import { describe, expect, it } from 'vitest';
import { textFilesType } from '../text-files-type.utils.js';

const type = textFilesType();
const toText = async (params: { bytes: Uint8Array; mediaType: string; signal?: AbortSignal }) => {
  const { bytes, mediaType, signal = new AbortController().signal } = params;

  return type.toText?.({ bytes, mediaType, signal });
};
const utf8 = (text: string) => new TextEncoder().encode(text);

describe('toText of prose', () => {
  it('decodes the text, drops a byte order mark and makes every line ending a line feed', async () => {
    const bytes = Uint8Array.from([0xef, 0xbb, 0xbf, ...utf8('# T\r\nbody\rend\n')]);

    expect(await toText({ bytes, mediaType: 'text/markdown' })).toBe('# T\nbody\nend\n');
    expect(await toText({ bytes: utf8('a\r\nb'), mediaType: 'text/plain' })).toBe('a\nb');
  });
});

describe('toText of data', () => {
  it('keeps JSON exactly as written: key order, spacing and numbers that cannot round-trip', async () => {
    const text = '{"z":1,"a":1e999,"big":123456789012345678901234567890,"f":1.10}';

    expect(await toText({ bytes: utf8(text), mediaType: 'application/json' })).toBe(text);
  });

  it('keeps CSV, TSV and NDJSON as written, quoted newlines and CRLF included, minus a byte order mark', async () => {
    const csv = 'a,b\r\n"x\r\ny",2\r\n';
    const bom = Uint8Array.from([0xef, 0xbb, 0xbf, ...utf8(csv)]);

    expect(await toText({ bytes: bom, mediaType: 'text/csv' })).toBe(csv);
    expect(await toText({ bytes: utf8('a\tb\n'), mediaType: 'text/tab-separated-values' })).toBe(
      'a\tb\n',
    );
    expect(
      await toText({ bytes: utf8('{"a":1}\n{"a":2}\n'), mediaType: 'application/x-ndjson' }),
    ).toBe('{"a":1}\n{"a":2}\n');
  });
});

describe('toText with a signal and a long input', () => {
  it('stops with the abort reason when the signal is already aborted', async () => {
    const controller = new AbortController();

    controller.abort(new Error('stop now'));

    await expect(
      toText({ bytes: utf8('abc'), mediaType: 'text/plain', signal: controller.signal }),
    ).rejects.toThrow('stop now');
  });

  it('stops between pieces when the signal aborts while it works, without decoding the rest', async () => {
    const controller = new AbortController();
    const bytes = new Uint8Array(32 * 1024 * 1024).fill(0x61);
    const pending = toText({ bytes, mediaType: 'text/plain', signal: controller.signal });

    // The first piece yields to the event loop, so this runs before the second is decoded.
    setImmediate(() => controller.abort(new Error('too slow')));

    await expect(pending).rejects.toThrow('too slow');
  });

  it('reads 32 MiB of one letter in a loose time bound, in full', async () => {
    const bytes = new Uint8Array(32 * 1024 * 1024).fill(0x61);
    const started = performance.now();
    const text = await toText({ bytes, mediaType: 'text/plain' });

    expect(text).toHaveLength(bytes.length);
    expect(performance.now() - started).toBeLessThan(10_000);
  });

  it('refuses invalid bytes with an invalid_attachment error even though inspect should have', async () => {
    await expect(
      toText({ bytes: Uint8Array.from([0xff]), mediaType: 'text/plain' }),
    ).rejects.toMatchObject({ reason: 'invalid_attachment' });
  });
});
