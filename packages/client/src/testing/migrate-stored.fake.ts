import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import { createClient } from '../client/client.helper.js';
import type { fakeServer } from './fake-server.fake.js';

/** Test-only: the conversation a migration test migrates. */
export const MIGRATED_ID = conversationIdSchema.parse('3b1f9a52-3c5e-4a77-9d64-0e2b7f1c8a99');

/** Test-only: a wait that returns at once, for a test that must not sleep. */
export const noWait = (): Promise<void> => Promise.resolve();

/** Test-only: the error Node's fetch throws when the server sent no headers within five minutes. */
export function headersTimeoutError(): TypeError {
  const cause = Object.assign(new Error('Headers Timeout Error'), {
    code: 'UND_ERR_HEADERS_TIMEOUT',
  });

  return new TypeError('fetch failed', { cause });
}

/**
 * Test-only: a client of `server` whose first `timeouts` migration POSTs fail as a fetch does when
 * it gives up on headers (all of them with `Infinity`); `posts()` counts the POSTs sent.
 */
export function clientTimingOutOnPost(params: {
  server: ReturnType<typeof fakeServer>;
  timeouts: number;
}) {
  const { server } = params;
  let left = params.timeouts;
  let posts = 0;
  const fetch = (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    if (init?.method !== 'POST') return server.fetch(input, init);

    posts += 1;

    if (left <= 0) return server.fetch(input, init);

    left -= 1;

    return Promise.reject(headersTimeoutError());
  };

  return {
    client: createClient({ url: 'http://server.test', token: 'secret-token-0123456789', fetch }),
    posts: () => posts,
  };
}
