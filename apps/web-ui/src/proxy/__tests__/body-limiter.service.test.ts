import { PassThrough, Readable, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { describe, expect, it } from 'vitest';
import { BodyIdleError, BodyTooLargeError } from '../../errors/gateway.errors.js';
import { BodyLimiter } from '../body-limiter.service.js';

function collector() {
  const chunks: Buffer[] = [];
  const sink = new Writable({
    write(chunk: Buffer, _encoding, callback) {
      chunks.push(chunk);
      callback();
    },
  });

  return { chunks, sink };
}

/** A limiter whose source is always ready to send, as a browser that is never held back is. */
function limiterOf(params: { maxBytes: number; idleMs: number }) {
  return new BodyLimiter({ ...params, sourceIsReady: () => true });
}

/** A sink that takes each chunk only after `delayMs`: a backend that is slow to read. */
function slowSink(delayMs: number) {
  const chunks: Buffer[] = [];
  const sink = new Writable({
    highWaterMark: 1,
    write(chunk: Buffer, _encoding, callback) {
      chunks.push(chunk);
      setTimeout(callback, delayMs);
    },
  });

  return { chunks, sink };
}

describe('the body limiter and a slow reader', () => {
  it('does not count the time the source is held back as idle: a slow backend is not a stalled browser', async () => {
    const source = new PassThrough();
    const { chunks, sink } = slowSink(80);
    const limiter = new BodyLimiter({
      maxBytes: 1_000_000,
      idleMs: 30,
      sourceIsReady: () => !source.isPaused(),
    });
    const done = pipeline(source, limiter, sink);

    // Chunks past the limiter's own buffer, so the slow sink really holds the source back.
    for (let index = 0; index < 5; index += 1) source.write(Buffer.alloc(40_000, 0x78));

    source.end();
    await done;

    expect(Buffer.concat(chunks)).toHaveLength(200_000);
  });

  it('still cuts a source that is ready and silent while the backend is slow', async () => {
    const source = new PassThrough();
    const { sink } = slowSink(10);
    const limiter = new BodyLimiter({
      maxBytes: 100,
      idleMs: 40,
      sourceIsReady: () => !source.isPaused(),
    });
    const done = pipeline(source, limiter, sink);

    source.write('x');

    await expect(done).rejects.toBeInstanceOf(BodyIdleError);
  });

  it('does not fail a body that is complete while the backend is still taking its last bytes', async () => {
    const source = new PassThrough();
    const { chunks, sink } = slowSink(150);
    const limiter = new BodyLimiter({
      maxBytes: 1_000_000,
      idleMs: 40,
      sourceIsReady: () => !source.isPaused(),
    });
    const done = pipeline(source, limiter, sink);

    source.write(Buffer.alloc(40_000, 0x78));
    source.end(Buffer.alloc(40_000, 0x79));
    await done;

    expect(Buffer.concat(chunks)).toHaveLength(80_000);
  });
});

describe('the body limiter', () => {
  it('passes every byte through unchanged, in order, up to the limit', async () => {
    const { chunks, sink } = collector();
    const limiter = limiterOf({ maxBytes: 10, idleMs: 1_000 });

    await pipeline(Readable.from([Buffer.from('abcde'), Buffer.from('fghij')]), limiter, sink);

    expect(Buffer.concat(chunks).toString()).toBe('abcdefghij');
  });

  it('fails with BodyTooLargeError at the byte past the limit, and passes on nothing past it', async () => {
    const { chunks, sink } = collector();
    const limiter = limiterOf({ maxBytes: 10, idleMs: 1_000 });
    const source = Readable.from([Buffer.from('abcdef'), Buffer.from('ghijk'), Buffer.from('lmn')]);

    await expect(pipeline(source, limiter, sink)).rejects.toBeInstanceOf(BodyTooLargeError);
    expect(Buffer.concat(chunks).toString()).toBe('abcdef');
  });

  it('counts what streams, whatever the request declared', async () => {
    const limiter = limiterOf({ maxBytes: 4, idleMs: 1_000 });
    const source = Readable.from(Array.from({ length: 5 }, () => Buffer.from('xy')));

    await expect(pipeline(source, limiter, collector().sink)).rejects.toBeInstanceOf(
      BodyTooLargeError,
    );
  });

  it('fails with BodyIdleError when no byte arrives for the idle time, before the first byte too', async () => {
    const stalled = new PassThrough();
    const limiter = limiterOf({ maxBytes: 10, idleMs: 30 });

    await expect(pipeline(stalled, limiter, collector().sink)).rejects.toBeInstanceOf(
      BodyIdleError,
    );
  });

  it('fails with BodyIdleError when the body stalls after it started', async () => {
    const source = new PassThrough();
    const limiter = limiterOf({ maxBytes: 10, idleMs: 40 });
    const done = pipeline(source, limiter, collector().sink);

    source.write('ab');

    await expect(done).rejects.toBeInstanceOf(BodyIdleError);
  });

  it('restarts the idle clock with each chunk, so a slow but steady body is not cut', async () => {
    const source = new PassThrough();
    const { chunks, sink } = collector();
    const limiter = limiterOf({ maxBytes: 100, idleMs: 80 });
    const done = pipeline(source, limiter, sink);

    for (let index = 0; index < 5; index += 1) {
      source.write('x');
      await new Promise((resolve) => setTimeout(resolve, 40));
    }

    source.end();
    await done;

    expect(Buffer.concat(chunks).toString()).toBe('xxxxx');
  });

  it('stops its clock when the body is complete, so nothing fires afterwards', async () => {
    const limiter = limiterOf({ maxBytes: 10, idleMs: 20 });

    await pipeline(Readable.from([Buffer.from('ab')]), limiter, collector().sink);
    await new Promise((resolve) => setTimeout(resolve, 60));

    expect(limiter.destroyed).toBe(true);
    expect(limiter.errored).toBeNull();
  });
});
