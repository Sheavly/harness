import { RefusedError } from '@sheavly/client/errors/client.errors';
import { describe, expect, it } from 'vitest';
import { ConversationsError } from '../../errors/cli.errors.js';
import { withServerWords } from '../stored.helper.js';

/** What `withServerWords` throws for a call that fails with `failure`. */
async function thrownFor(failure: Error): Promise<unknown> {
  return withServerWords({
    run: () => Promise.reject(failure),
    hints: { conversation_live: 'close it first' },
  }).then(
    () => undefined,
    (caughtError: unknown) => caughtError,
  );
}

describe('withServerWords', () => {
  it('says what the server said and, for a code it has a hint for, what to do', async () => {
    const thrown = await thrownFor(
      new RefusedError({ status: 409, code: 'conversation_live', message: 'It is live' }),
    );

    expect(thrown).toBeInstanceOf(ConversationsError);
    expect(thrown).toHaveProperty('message', 'It is live — close it first');
  });

  it('says only what the server said for a code with no hint, with control characters escaped', async () => {
    const thrown = await thrownFor(
      new RefusedError({ status: 404, code: 'not_found', message: 'No \u001b[31mconversation' }),
    );

    expect(thrown).toHaveProperty('message', 'No \\u001b[31mconversation');
  });

  it('lets a failure that is not a refusal through unchanged', async () => {
    const failure = new TypeError('fetch failed');

    expect(await thrownFor(failure)).toBe(failure);
  });
});
