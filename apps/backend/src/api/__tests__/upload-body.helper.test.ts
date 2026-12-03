import { describe, expect, it } from 'vitest';
import { readBoundedBody } from '../upload-body.helper.js';

const never = new AbortController().signal;
const LONG_MS = 5000;

/** A request whose body is `chunks`, sent with `headers`; `stream` says how the body goes on. */
function requestOf(params: {
  chunks: Uint8Array[];
  headers?: Record<string, string>;
  after?: (controller: ReadableStreamDefaultController<Uint8Array>) => void;
}): Request {
  const { chunks, headers, after } = params;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);

      if (after) after(controller);
      else controller.close();
    },
  });

  return new Request('http://localhost/upload', {
    method: 'POST',
    body,
    ...(headers && { headers }),
    duplex: 'half',
  });
}

// Buffers, which is what the reader returns and `toEqual` tells from a plain Uint8Array.
const bytes = (...values: number[]) => Buffer.from(values);

describe('readBoundedBody', () => {
  it('gathers a body of known length into one buffer, as it was sent', async () => {
    const request = requestOf({
      chunks: [bytes(1, 2), bytes(3, 4, 5)],
      headers: { 'content-length': '5' },
    });

    expect(
      await readBoundedBody({ request, maxBytes: 10, idleMs: LONG_MS, signal: never }),
    ).toEqual(bytes(1, 2, 3, 4, 5));
  });

  it('gathers a chunked body, which has no length, as it was sent', async () => {
    const request = requestOf({ chunks: [bytes(1), bytes(2), bytes(3)] });
    const body = await readBoundedBody({ request, maxBytes: 10, idleMs: LONG_MS, signal: never });

    expect(request.headers.get('content-length')).toBeNull();
    expect(body).toEqual(bytes(1, 2, 3));
  });

  it('returns what arrived, and no more, when the body is shorter than it said, and when it is longer', async () => {
    const shorter = requestOf({ chunks: [bytes(1, 2)], headers: { 'content-length': '9' } });
    const longer = requestOf({ chunks: [bytes(1, 2, 3, 4)], headers: { 'content-length': '2' } });

    expect(
      await readBoundedBody({ request: shorter, maxBytes: 10, idleMs: LONG_MS, signal: never }),
    ).toEqual(bytes(1, 2));
    expect(
      await readBoundedBody({ request: longer, maxBytes: 10, idleMs: LONG_MS, signal: never }),
    ).toEqual(bytes(1, 2, 3, 4));
  });

  it('does not size a buffer by a length it cannot trust: a nonsense or over-limit one is read as chunks, bounded', async () => {
    for (const length of ['abc', '-5', '1e3', '999999999999']) {
      const request = requestOf({
        chunks: [bytes(1, 2, 3)],
        headers: { 'content-length': length },
      });

      expect(
        await readBoundedBody({ request, maxBytes: 10, idleMs: LONG_MS, signal: never }),
      ).toEqual(bytes(1, 2, 3));
    }
  });

  it('accepts a body of exactly the limit and refuses one a byte over, 413, whatever it declared', async () => {
    const exact = requestOf({ chunks: [new Uint8Array(10)] });
    const over = requestOf({ chunks: [new Uint8Array(6), new Uint8Array(5)] });
    const liar = requestOf({
      chunks: [new Uint8Array(11)],
      headers: { 'content-length': '3' },
    });

    expect(
      (await readBoundedBody({ request: exact, maxBytes: 10, idleMs: LONG_MS, signal: never }))
        .byteLength,
    ).toBe(10);
    await expect(
      readBoundedBody({ request: over, maxBytes: 10, idleMs: LONG_MS, signal: never }),
    ).rejects.toMatchObject({ status: 413 });
    await expect(
      readBoundedBody({ request: liar, maxBytes: 10, idleMs: LONG_MS, signal: never }),
    ).rejects.toMatchObject({ status: 413 });
  });

  it('is 408 for a body that sends nothing for the idle time, and cancels what is left of it', async () => {
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      start: (controller) => controller.enqueue(bytes(1)),
      cancel: () => {
        cancelled = true;
      },
    });
    const request = new Request('http://localhost/upload', {
      method: 'POST',
      body,
      duplex: 'half',
    });

    await expect(
      readBoundedBody({ request, maxBytes: 10, idleMs: 40, signal: never }),
    ).rejects.toMatchObject({ status: 408 });
    expect(cancelled).toBe(true);
  });

  it('does not count the time a body keeps coming against the idle time', async () => {
    const request = requestOf({
      chunks: [bytes(1)],
      after: (controller) => {
        let sent = 1;
        const timer = setInterval(() => {
          sent += 1;
          controller.enqueue(bytes(sent));

          if (!(sent === 5)) {
            return;
          }

          clearInterval(timer);
          controller.close();
        }, 20);
      },
    });

    expect(await readBoundedBody({ request, maxBytes: 10, idleMs: 120, signal: never })).toEqual(
      bytes(1, 2, 3, 4, 5),
    );
  });

  it('ends with the signal’s reason when it aborts while the body is awaited, and when it had aborted already', async () => {
    const stalled = () => requestOf({ chunks: [bytes(1)], after: () => undefined });
    const gone = new AbortController();
    const reason = new Error('deadline');
    const reading = readBoundedBody({
      request: stalled(),
      maxBytes: 10,
      idleMs: LONG_MS,
      signal: gone.signal,
    });

    gone.abort(reason);
    await expect(reading).rejects.toBe(reason);
    await expect(
      readBoundedBody({
        request: stalled(),
        maxBytes: 10,
        idleMs: LONG_MS,
        signal: AbortSignal.abort(reason),
      }),
    ).rejects.toBe(reason);
  });

  it('is 400 for a body that breaks off, with the cause kept', async () => {
    const broken = new Error('socket closed');
    const request = requestOf({
      chunks: [bytes(1)],
      after: (controller) => controller.error(broken),
    });

    await expect(
      readBoundedBody({ request, maxBytes: 10, idleMs: LONG_MS, signal: never }),
    ).rejects.toMatchObject({ status: 400, cause: broken });
  });

  it('answers an empty body, and a request with none, as no bytes', async () => {
    const empty = requestOf({ chunks: [] });
    const none = new Request('http://localhost/upload', { method: 'POST' });

    expect(
      (await readBoundedBody({ request: empty, maxBytes: 10, idleMs: LONG_MS, signal: never }))
        .byteLength,
    ).toBe(0);
    expect(
      (await readBoundedBody({ request: none, maxBytes: 10, idleMs: LONG_MS, signal: never }))
        .byteLength,
    ).toBe(0);
  });
});
