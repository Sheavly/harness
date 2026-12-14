import { Readable, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { describe, expect, it } from 'vitest';
import { TokenInResponseError } from '../../errors/gateway.errors.js';
import { BACKEND_TOKEN } from '../../testing/backend-token.constants.js';
import { TokenScanner } from '../token-scanner.service.js';

const TOKEN = Buffer.from(BACKEND_TOKEN);
const DOT = Buffer.from('.');

/** Filler that shares no byte with the token, so any token byte in the output is a leak. */
const filler = (length: number) => Buffer.alloc(length, DOT[0]);

/** Runs the chunks through a scanner as written, and returns everything that came out and how it ended. */
async function scan(chunks: Buffer[]): Promise<{ out: Buffer; error: unknown }> {
  const out: Buffer[] = [];
  const sink = new Writable({
    write(chunk: Buffer, _encoding, callback) {
      out.push(Buffer.from(chunk));
      callback();
    },
  });
  let error: unknown;

  await pipeline(
    Readable.from(chunks, { objectMode: false }),
    new TokenScanner({ token: TOKEN }),
    sink,
  ).catch((caughtError: unknown) => {
    error = caughtError;
  });

  return { out: Buffer.concat(out), error };
}

/** The whole, as one chunk and cut in two at every position, comes out unchanged and with no error. */
async function expectPassedUnchanged(whole: Buffer): Promise<void> {
  for (const chunks of [[whole], ...twoWaySplits(whole)]) {
    const { out, error } = await scan(chunks);

    expect(error).toBeUndefined();
    expect(out.equals(whole)).toBe(true);
  }
}

/** What the scanner has ready to read right now, as text, or undefined when nothing. */
const readyText = (scanner: TokenScanner) => (scanner.read() as Buffer | null)?.toString();

/** The ways to cut a buffer into chunks that matter for a token: at every position, in two. */
const twoWaySplits = (whole: Buffer) =>
  Array.from({ length: whole.length - 1 }, (_value, index) => [
    whole.subarray(0, index + 1),
    whole.subarray(index + 1),
  ]);

describe('a stream without the token', () => {
  it.each([
    ['one chunk', [Buffer.from('{"ok":true,"items":[1,2,3]}')]],
    [
      'many small chunks',
      Array.from({ length: 40 }, (_value, index) => Buffer.from(`event ${index}\n`)),
    ],
    ['an empty stream', []],
    ['a single byte', [Buffer.from('x')]],
  ])('passes unchanged: %s', async (_name, chunks) => {
    const { out, error } = await scan(chunks);

    expect(error).toBeUndefined();
    expect(out.equals(Buffer.concat(chunks))).toBe(true);
  });

  it('passes an event at once when it does not end like the start of the token', () => {
    const scanner = new TokenScanner({ token: TOKEN });

    scanner.write(Buffer.from('data: {"n":1}\n\n'));

    expect(readyText(scanner)).toBe('data: {"n":1}\n\n');
  });
});

describe('a stream that carries the token whole', () => {
  it('ends with TokenInResponseError, and passes none of the chunk it was in', async () => {
    const { out, error } = await scan([Buffer.concat([filler(5), TOKEN, filler(5)])]);

    expect(error).toBeInstanceOf(TokenInResponseError);
    expect(out).toHaveLength(0);
  });

  it('has an error that holds no part of the token or of the stream', async () => {
    const { error } = await scan([Buffer.concat([filler(5), TOKEN])]);
    const text = `${String(error)} ${(error as Error).stack ?? ''}`;

    expect(text).not.toContain(BACKEND_TOKEN);
    expect(text).not.toContain(BACKEND_TOKEN.slice(0, 12));
  });

  it('is found at the very start of the stream', async () => {
    const { out, error } = await scan([Buffer.concat([TOKEN, filler(20)])]);

    expect(error).toBeInstanceOf(TokenInResponseError);
    expect(out).toHaveLength(0);
  });

  it('is found at the very end of the stream', async () => {
    const { out, error } = await scan([filler(20), Buffer.concat([filler(20), TOKEN])]);

    expect(error).toBeInstanceOf(TokenInResponseError);
    expect(out.every((byte) => byte === DOT[0])).toBe(true);
  });

  it('is found when it is the whole stream', async () => {
    const { out, error } = await scan([TOKEN]);

    expect(error).toBeInstanceOf(TokenInResponseError);
    expect(out).toHaveLength(0);
  });

  it('is found echoed in the way a backend would: as an Authorization header in JSON', async () => {
    const body = Buffer.from(JSON.stringify({ authorization: `Bearer ${BACKEND_TOKEN}` }));

    expect((await scan([body])).error).toBeInstanceOf(TokenInResponseError);
  });
});

describe('a token split across chunks', () => {
  it('is found at every split position of two chunks, and not one byte of it is passed on', async () => {
    const whole = Buffer.concat([filler(30), TOKEN, filler(30)]);

    for (const chunks of twoWaySplits(whole)) {
      const { out, error } = await scan(chunks);

      expect(error, `split at ${String(chunks[0]?.length)}`).toBeInstanceOf(TokenInResponseError);
      expect(out.every((byte) => byte === DOT[0])).toBe(true);
    }
  });

  it('is found at every pair of split positions of three chunks', async () => {
    const whole = Buffer.concat([filler(3), TOKEN, filler(3)]);

    for (let first = 1; first < whole.length - 1; first += 1) {
      for (let second = first + 1; second < whole.length; second += 1) {
        const chunks = [
          whole.subarray(0, first),
          whole.subarray(first, second),
          whole.subarray(second),
        ];
        const { out, error } = await scan(chunks);

        expect(error, `splits ${String(first)}, ${String(second)}`).toBeInstanceOf(
          TokenInResponseError,
        );
        expect(out.every((byte) => byte === DOT[0])).toBe(true);
      }
    }
  });

  it('is found in a stream of one-byte chunks, and not one byte of it is passed on', async () => {
    const whole = Buffer.concat([filler(10), TOKEN, filler(10)]);
    const { out, error } = await scan(Array.from(whole, (byte) => Buffer.from([byte])));

    expect(error).toBeInstanceOf(TokenInResponseError);
    expect(out.every((byte) => byte === DOT[0])).toBe(true);
  });

  it('is found when it starts the stream and arrives one byte at a time', async () => {
    const { out, error } = await scan(Array.from(TOKEN, (byte) => Buffer.from([byte])));

    expect(error).toBeInstanceOf(TokenInResponseError);
    expect(out).toHaveLength(0);
  });

  it('is found when it ends the stream and arrives one byte at a time', async () => {
    const { out, error } = await scan(
      Array.from(Buffer.concat([filler(5), TOKEN]), (byte) => Buffer.from([byte])),
    );

    expect(error).toBeInstanceOf(TokenInResponseError);
    expect(out.every((byte) => byte === DOT[0])).toBe(true);
  });

  it('is found after a long run of chunks that each end like the start of the token', async () => {
    // Every chunk ends with a growing start of the token, so the held bytes are replaced many times.
    const chunks = [filler(3), TOKEN.subarray(0, 1), filler(3), TOKEN.subarray(0, 5), filler(1)];

    expect((await scan([...chunks, TOKEN])).error).toBeInstanceOf(TokenInResponseError);
  });
});

describe('a stream with a near miss', () => {
  const nearMisses: [string, Buffer][] = [
    ['the token minus its last byte', TOKEN.subarray(0, TOKEN.length - 1)],
    ['the token minus its first byte', TOKEN.subarray(1)],
    ['the token with its middle byte changed', Buffer.from(TOKEN).fill(0x21, 25, 26)],
    ['the token with its first byte changed', Buffer.from(TOKEN).fill(0x21, 0, 1)],
    ['the token with its last byte changed', Buffer.from(TOKEN).fill(0x21, TOKEN.length - 1)],
    [
      'the token with a byte inserted',
      Buffer.concat([TOKEN.subarray(0, 20), DOT, TOKEN.subarray(20)]),
    ],
  ];

  it.each(nearMisses)('passes unchanged: %s', async (_name, nearMiss) => {
    await expectPassedUnchanged(Buffer.concat([filler(10), nearMiss, filler(10)]));
  });

  it('passes the token minus a byte at the very end of the stream, which is held until the end', async () => {
    const whole = Buffer.concat([filler(10), TOKEN.subarray(0, TOKEN.length - 1)]);
    const { out, error } = await scan([whole]);

    expect(error).toBeUndefined();
    expect(out.equals(whole)).toBe(true);
  });

  it('passes the token minus a byte, in one-byte chunks', async () => {
    const whole = Buffer.concat([filler(4), TOKEN.subarray(0, TOKEN.length - 1), filler(4)]);
    const { out, error } = await scan(Array.from(whole, (byte) => Buffer.from([byte])));

    expect(error).toBeUndefined();
    expect(out.equals(whole)).toBe(true);
  });

  it('holds back only the start of the token that ends a chunk, and passes it with the next chunk', () => {
    const scanner = new TokenScanner({ token: TOKEN });

    scanner.write(Buffer.concat([filler(4), TOKEN.subarray(0, 6)]));

    expect(readyText(scanner)).toBe('....');

    scanner.write(Buffer.from('xyz'));

    expect(readyText(scanner)).toBe(`${TOKEN.subarray(0, 6).toString()}xyz`);
  });

  it('passes a repeated start of the token without losing or doubling a byte', async () => {
    await expectPassedUnchanged(
      Buffer.concat([TOKEN.subarray(0, 8), TOKEN.subarray(0, 8), TOKEN.subarray(0, 3), filler(2)]),
    );
  });
});

describe('a one-byte token', () => {
  it('is found, and a stream without it passes', async () => {
    const found = new TokenScanner({ token: Buffer.from('Z') });
    const sink = new Writable({ write: (_chunk, _encoding, callback) => callback() });

    await expect(pipeline(Readable.from([Buffer.from('abZ')]), found, sink)).rejects.toBeInstanceOf(
      TokenInResponseError,
    );

    const passed = new TokenScanner({ token: Buffer.from('Z') });

    passed.write(Buffer.from('abc'));
    expect(readyText(passed)).toBe('abc');
  });
});
