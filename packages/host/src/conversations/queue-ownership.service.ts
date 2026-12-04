import { AttachmentError } from '@sheavly/core/errors/attachment.errors';
import type {
  AttachmentRef,
  StoredAttachment,
} from '@sheavly/protocol/attachment/attachment.types';

/**
 * The files a conversation's queue stored for its own lines and still answers for: stored when a
 * line was queued, and not yet part of a user message. Only a file a line freshly stored is here,
 * never one a line merely named, so removing that line deletes nothing of what a message or an
 * earlier prompt already holds. It is the queue's, not each line's: two lines that name one file
 * keep it until the last of them is gone, whichever of them stored it.
 *
 * In memory only. A queue a restart restores owns nothing: what it stored before is left in the
 * store, since nothing says which of its files a message holds, and a file is never deleted on a
 * guess.
 */
export class QueueOwnership {
  readonly #owned = new Set<AttachmentRef>();
  /** Orphans handed out and not yet reported deleted: a reference to one must fail. */
  readonly #deleting = new Set<AttachmentRef>();

  /** Starts answering for `refs`, which a line was just queued with. */
  own(refs: readonly AttachmentRef[]): void {
    for (const ref of refs) this.#owned.add(ref);
  }

  /**
   * Stops answering for `refs` for good: another prompt or line has resolved them, so it may hold
   * them in a message before this queue can know, and a file is never deleted on that guess. Called
   * in the same synchronous step as the lookup that found the file, so no removal can run between
   * the lookup and the release. The cost is a leak: a released file stays in the store even if
   * every line that names it is removed, until the conversation is deleted.
   *
   * @throws AttachmentError `not_found`, releasing nothing, when one of `refs` is being deleted
   * now (`takeOrphans` handed it out and `deleted` was not told yet): the lookup found a file the
   * store is about to remove, so the prompt must not hold it.
   */
  release(refs: readonly AttachmentRef[]): void {
    if (refs.some((ref) => this.#deleting.has(ref))) {
      throw new AttachmentError({
        reason: 'not_found',
        message: 'A file this prompt names was removed with the queued line that stored it.',
      });
    }

    for (const ref of refs) this.#owned.delete(ref);
  }

  /** Says the deletes of `refs`, taken with `takeOrphans`, are over, whether they worked or not. */
  deleted(refs: readonly AttachmentRef[]): void {
    for (const ref of refs) this.#deleting.delete(ref);
  }

  /**
   * Stops answering for `attachments`: a run took them into its user message. A file another
   * prompt or line named was released when that reference was resolved, so a file handed over
   * here that a waiting line still names is already not owned: this never makes a line's file
   * deletable, and an unsure case leaks rather than deletes.
   */
  handOver(attachments: readonly StoredAttachment[]): void {
    for (const { attachment } of attachments) this.#owned.delete(attachment);
  }

  /**
   * The owned files that none of `kept` names, which are no longer owned afterwards: nothing in
   * the queue holds them any more, so they are the caller's to delete, and to report with
   * `deleted` once done: until then a reference to one fails (`release`).
   */
  takeOrphans(kept: readonly StoredAttachment[]): AttachmentRef[] {
    const named = new Set(kept.map(({ attachment }) => attachment));
    const orphans = [...this.#owned].filter((ref) => !named.has(ref));

    for (const ref of orphans) {
      this.#owned.delete(ref);
      this.#deleting.add(ref);
    }

    return orphans;
  }
}
