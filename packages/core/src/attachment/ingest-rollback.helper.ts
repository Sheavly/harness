import type { AttachmentRef } from '@sheavly/protocol/attachment/attachment.types';
import { AttachmentError } from '../errors/attachment.errors.js';
import type { AttachmentStore } from './attachment.types.js';

/**
 * Deletes `refs`, the files one call stored before `failure`, and returns what that call should
 * throw: `failure` itself, never masked. A delete that fails is swallowed (the caller is already
 * failing and the store says what it can), but not silently: when `failure` is an
 * `AttachmentError` the returned error keeps its reason, adds a fixed note and holds the delete
 * failures on its `cause`, so the leftovers are on record. Any other failure (an abort's reason)
 * is returned as it is, because it is what the caller tests for.
 */
export async function undoPuts(params: {
  store: AttachmentStore;
  refs: readonly AttachmentRef[];
  failure: unknown;
}): Promise<unknown> {
  const { store, refs, failure } = params;
  const leftovers: unknown[] = [];

  for (const ref of refs) {
    try {
      await store.delete(ref);
    } catch (caughtError) {
      leftovers.push(caughtError);
    }
  }

  if (leftovers.length === 0 || !(failure instanceof AttachmentError)) return failure;

  return new AttachmentError({
    reason: failure.reason,
    message: `${failure.message} Some files stored for it could not be removed again.`,
    cause: new AggregateError([failure, ...leftovers], 'The attachments and their cleanup failed'),
  });
}
