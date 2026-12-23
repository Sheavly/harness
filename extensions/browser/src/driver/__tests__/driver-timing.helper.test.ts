import { describe, expect, it } from 'vitest';
import { bounded, sleep } from '../driver-timing.helper.js';
import { PageActionError } from '../driver.errors.js';
import { truncateUtf8 } from '../page-text.utils.js';

describe('a wait that a hung page cannot hold', () => {
  it('returns what the operation returns when it is in time', async () => {
    expect(await bounded({ operation: Promise.resolve(7), ms: 100 })).toBe(7);
  });

  it('gives up on an operation that never ends, with a time-out', async () => {
    await expect(
      bounded({ operation: new Promise(() => undefined), ms: 20 }),
    ).rejects.toMatchObject({
      code: 'timed-out',
    });
  });

  it('gives up when the call is cancelled, and at once when it already was', async () => {
    const cancel = new AbortController();
    const waiting = bounded({
      operation: new Promise(() => undefined),
      ms: 5000,
      signal: cancel.signal,
    });

    cancel.abort();

    await expect(waiting).rejects.toMatchObject({ code: 'cancelled' });
    await expect(
      bounded({ operation: new Promise(() => undefined), ms: 5000, signal: cancel.signal }),
    ).rejects.toBeInstanceOf(PageActionError);
  });

  it('passes on the failure of an operation that fails in time', async () => {
    await expect(
      bounded({ operation: Promise.reject(new Error('boom')), ms: 100 }),
    ).rejects.toThrow('boom');
  });

  it('does not end the process when the operation fails after the wait gave up', async () => {
    let fail: (caughtError: Error) => void = () => undefined;
    const operation = new Promise<never>((_resolve, reject) => {
      fail = reject;
    });

    await expect(bounded({ operation, ms: 10 })).rejects.toMatchObject({ code: 'timed-out' });

    fail(new Error('late'));
    await sleep(20);
  });
});

describe('cutting page text to a number of bytes', () => {
  it('leaves text that fits', () => {
    expect(truncateUtf8({ text: 'hello', maxBytes: 5 })).toBe('hello');
  });

  it('cuts on bytes, not characters', () => {
    expect(truncateUtf8({ text: 'abcdef', maxBytes: 3 })).toBe('abc');
  });

  it('never ends in the middle of a character', () => {
    // Each of these is three bytes: a limit of 4 keeps one whole character.
    expect(truncateUtf8({ text: '\u20ac\u20ac\u20ac', maxBytes: 4 })).toBe('\u20ac');
    expect(truncateUtf8({ text: '\u20ac', maxBytes: 2 })).toBe('');
  });

  it('keeps nothing for a limit of zero', () => {
    expect(truncateUtf8({ text: 'abc', maxBytes: 0 })).toBe('');
  });
});
