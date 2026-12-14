import { Readable, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { describe, expect, it } from 'vitest';
import { BACKEND_TOKEN } from '../../testing/backend-token.constants.js';
import { TokenScanner } from '../token-scanner.service.js';

const MEBIBYTE = 1024 * 1024;
const TOTAL_BYTES = 300 * MEBIBYTE;
const CHUNK_BYTES = 64 * 1024;

// RSS counts garbage the collector has not got to yet, and 300 MiB of one-use buffers leaves up to
// about 130 MiB of it; a scanner that held the stream would add the whole 300 MiB on top of that.
// The tight check is the gap between what was made and what was read, below.
const RSS_BOUND_BYTES = 220 * MEBIBYTE;
const GAP_BOUND_BYTES = 4 * MEBIBYTE;

// The scan must cost constant memory and must not break backpressure, however long the answer.
// A scanner that collected the stream, or one that read ahead without waiting for the reader,
// would show here as a number near 300 MiB.
describe('a very long stream through the scanner', () => {
  it('keeps memory flat and never reads far ahead of the slow reader', async () => {
    let produced = 0;
    let consumed = 0;
    let widestGap = 0;
    let rssPeak = 0;
    const source = new Readable({
      highWaterMark: CHUNK_BYTES,
      read() {
        if (produced >= TOTAL_BYTES) {
          this.push(null);

          return;
        }

        // A fresh buffer each time, so a scanner that kept them all would show in the memory.
        produced += CHUNK_BYTES;
        this.push(Buffer.alloc(CHUNK_BYTES, 0x2e));
      },
    });
    const sink = new Writable({
      write(chunk: Buffer, _encoding, callback) {
        consumed += chunk.length;
        widestGap = Math.max(widestGap, produced - consumed);
        rssPeak = Math.max(rssPeak, process.memoryUsage().rss);

        // A reader that is slower than the source, every so often.
        if (consumed % (16 * MEBIBYTE) < CHUNK_BYTES) setTimeout(callback, 5);
        else callback();
      },
    });
    const rssStart = process.memoryUsage().rss;

    await pipeline(source, new TokenScanner({ token: Buffer.from(BACKEND_TOKEN) }), sink);

    expect(consumed).toBe(TOTAL_BYTES);
    // Source, scanner and sink hold a few chunks each; far less than 4 MiB, never 300.
    expect(widestGap).toBeLessThan(GAP_BOUND_BYTES);
    expect(rssPeak - rssStart).toBeLessThan(RSS_BOUND_BYTES);
  }, 120_000);

  it('finds the token at the very end of 300 MiB, without holding the 300 MiB before it', async () => {
    let produced = 0;
    let rssPeak = 0;
    const rssStart = process.memoryUsage().rss;
    const token = Buffer.from(BACKEND_TOKEN);
    let tokenSent = false;
    const source = new Readable({
      highWaterMark: CHUNK_BYTES,
      read() {
        if (produced < TOTAL_BYTES) {
          produced += CHUNK_BYTES;
          this.push(Buffer.alloc(CHUNK_BYTES, 0x2e));
        } else if (!tokenSent) {
          // The token arrives last, split over two chunks.
          tokenSent = true;
          this.push(token.subarray(0, 20));
          this.push(token.subarray(20));
          this.push(null);
        }
      },
    });
    let seenBytes = 0;
    let widestGap = 0;
    const sink = new Writable({
      write(chunk: Buffer, _encoding, callback) {
        seenBytes += chunk.length;
        widestGap = Math.max(widestGap, produced - seenBytes);
        rssPeak = Math.max(rssPeak, process.memoryUsage().rss);
        callback();
      },
    });

    await expect(pipeline(source, new TokenScanner({ token }), sink)).rejects.toThrow(
      'carried the token',
    );

    // Everything before the token was passed on; not one byte of the token was.
    expect(seenBytes).toBe(TOTAL_BYTES);
    expect(widestGap).toBeLessThan(GAP_BOUND_BYTES);
    expect(rssPeak - rssStart).toBeLessThan(RSS_BOUND_BYTES);
  }, 120_000);
});
