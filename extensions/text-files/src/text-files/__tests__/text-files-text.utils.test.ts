import { describe, expect, it } from 'vitest';
import { cpuMillisecondsAsync } from '../../testing/cpu-time.fake.js';
import { TEXT_FORM_MAX_CHARS } from '../text-files.constants.js';
import { textFilesType } from '../text-files-type.utils.js';

/** The largest file the harness takes, and the most CPU `toText` may spend on it: three times the slowest shape measured (0.3 s); the old code took 4.5 s. */
const HOSTILE_FILE_BYTES = 32 * 1024 * 1024;
const HOSTILE_FILE_CPU_MS = 1_000;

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

describe('toText of prose across a piece boundary', () => {
  const PIECE = 1_048_576;

  it('keeps a CRLF split between two pieces one line break', async () => {
    const bytes = new Uint8Array(PIECE + 2).fill(0x61);

    bytes.set([0x0d, 0x0a, 0x62], PIECE - 1);

    const text = await toText({ bytes, mediaType: 'text/plain' });

    expect(text).toHaveLength(PIECE + 1);
    expect(text?.slice(PIECE - 2)).toBe('a\nb');
  });

  it('makes a lone CR at the end of a piece one break, and two CRs two', async () => {
    const lone = new Uint8Array(PIECE + 1).fill(0x61);
    const twice = new Uint8Array(PIECE + 2).fill(0x61);

    lone.set([0x0d, 0x62], PIECE - 1);
    twice.set([0x0d, 0x0d], PIECE - 1);

    expect((await toText({ bytes: lone, mediaType: 'text/plain' }))?.slice(PIECE - 2)).toBe('a\nb');
    expect((await toText({ bytes: twice, mediaType: 'text/plain' }))?.slice(PIECE - 2)).toBe(
      'a\n\na',
    );
  });

  it('leaves a CRLF that is split in data as it was written', async () => {
    const bytes = new Uint8Array(PIECE + 2).fill(0x61);

    bytes.set([0x0d, 0x0a, 0x62], PIECE - 1);

    expect((await toText({ bytes, mediaType: 'text/csv' }))?.slice(PIECE - 2)).toBe('a\r\nb');
  });
});

describe('toText and the cap', () => {
  it('gives a text that fits the cap whole, and the cap plus one character when the file is longer', async () => {
    const exactly = new Uint8Array(TEXT_FORM_MAX_CHARS).fill(0x61);
    const one = new Uint8Array(TEXT_FORM_MAX_CHARS + 1).fill(0x61);
    const more = new Uint8Array(TEXT_FORM_MAX_CHARS + 5_000_000).fill(0x61);

    expect(await toText({ bytes: exactly, mediaType: 'text/plain' })).toHaveLength(
      TEXT_FORM_MAX_CHARS,
    );
    expect(await toText({ bytes: one, mediaType: 'text/plain' })).toHaveLength(
      TEXT_FORM_MAX_CHARS + 1,
    );
    expect(await toText({ bytes: more, mediaType: 'text/plain' })).toHaveLength(
      TEXT_FORM_MAX_CHARS + 1,
    );
  });

  it('counts the cap in characters, whatever their width in bytes, and keeps the start of the file', async () => {
    const wide = utf8(`${'日'.repeat(TEXT_FORM_MAX_CHARS)}XYZ`);
    const text = await toText({ bytes: wide, mediaType: 'text/plain' });

    expect(text).toHaveLength(TEXT_FORM_MAX_CHARS + 1);
    expect(text?.startsWith('日日')).toBe(true);
    expect(text?.endsWith('日X')).toBe(true);
  });

  it('does not decode what it will not give: a bad byte past the cap is never seen', async () => {
    const bytes = new Uint8Array(TEXT_FORM_MAX_CHARS + 3_000_000).fill(0x61);

    bytes[bytes.length - 1] = 0xff;

    expect(await toText({ bytes, mediaType: 'text/plain' })).toHaveLength(TEXT_FORM_MAX_CHARS + 1);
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
    // 1.7 million characters of 3 bytes: five pieces, and under the cap, so nothing ends it early.
    const bytes = utf8('日'.repeat(1_700_000));
    const pending = toText({ bytes, mediaType: 'text/plain', signal: controller.signal });

    // Each piece yields to the event loop, so this runs before the last pieces are decoded.
    setImmediate(() => controller.abort(new Error('too slow')));

    await expect(pending).rejects.toThrow('too slow');
  });

  it.each([
    ['text/plain', 0x0a],
    ['text/plain', 0x0d],
    ['text/markdown', 0x61],
    ['text/csv', 0x0a],
    ['text/csv', 0x22],
    ['application/x-ndjson', 0x0a],
    ['application/json', 0x5b],
  ])(
    'reads 32 MiB of %s byte %i in little CPU and gives only the capped prefix',
    async (mediaType, byte) => {
      const bytes = new Uint8Array(HOSTILE_FILE_BYTES).fill(byte);
      let text: string | undefined;
      const cpu = await cpuMillisecondsAsync(async () => {
        text = await toText({ bytes, mediaType });
      });

      expect(text?.length).toBe(TEXT_FORM_MAX_CHARS + 1);
      expect(cpu).toBeLessThan(HOSTILE_FILE_CPU_MS);
    },
  );

  it('refuses invalid bytes with an invalid_attachment error even though inspect should have', async () => {
    await expect(
      toText({ bytes: Uint8Array.from([0xff]), mediaType: 'text/plain' }),
    ).rejects.toMatchObject({ reason: 'invalid_attachment' });
  });
});
