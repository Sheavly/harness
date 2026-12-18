import { expect, vi } from 'vitest';
import { createClient } from '@sheavly/client/client/client.helper';

/**
 * Test-only: the real client over a `fetch` that never answers and, like a browser's, rejects when
 * the request's signal aborts. `signals` are the signals the requests were made with, so a test
 * can see that the one it gave is the one that reached the transport, and that it was let go.
 */
export function hangingClient() {
  const signals: AbortSignal[] = [];
  const client = createClient({
    url: 'http://server.test',
    token: 'secret-token-0123456789',
    fetch: (_input, init) =>
      new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal;

        if (!signal) return;

        signals.push(signal);
        signal.addEventListener(
          'abort',
          () => {
            reject(new DOMException('The operation was aborted', 'AbortError'));
          },
          { once: true },
        );
      }),
  });

  /**
   * Starts a request with a signal of its own, aborts it once the transport has it, and fails the
   * test unless the request was let go: the transport's signal was the caller's, still open until
   * the abort, and the request rejected.
   */
  const expectLetGoOnAbort = async (start: (signal: AbortSignal) => Promise<unknown>) => {
    const stop = new AbortController();
    const sending = start(stop.signal);

    await vi.waitFor(() => expect(signals).toHaveLength(1));
    expect(signals[0]?.aborted).toBe(false);
    stop.abort();
    await expect(sending).rejects.toBeDefined();
    expect(signals[0]?.aborted).toBe(true);
  };

  return { client, signals, expectLetGoOnAbort };
}
