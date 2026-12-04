import { describe, expect, it } from 'vitest';
import { RefusedError } from '../../errors/client.errors.js';
import { answerWhileWaiting } from '../approvals.helper.js';

describe('answerWhileWaiting', () => {
  it('treats an approval that is no longer waiting as answered, and throws anything else', async () => {
    const gone = new RefusedError({ status: 404, code: 'unknown_approval', message: 'gone' });
    const other = new RefusedError({ status: 404, code: 'not_found', message: 'no conversation' });

    await expect(answerWhileWaiting(() => Promise.reject(gone))).resolves.toBeUndefined();
    await expect(answerWhileWaiting(() => Promise.resolve())).resolves.toBeUndefined();
    await expect(answerWhileWaiting(() => Promise.reject(other))).rejects.toBe(other);
    await expect(answerWhileWaiting(() => Promise.reject(new Error('reset')))).rejects.toThrow(
      'reset',
    );
  });
});
