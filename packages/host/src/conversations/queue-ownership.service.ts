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

  /** Starts answering for `refs`, which a line was just queued with. */
  own(refs: readonly AttachmentRef[]): void {
    for (const ref of refs) this.#owned.add(ref);
  }

  /** Stops answering for `attachments`: a run took them into its user message. */
  handOver(attachments: readonly StoredAttachment[]): void {
    for (const { attachment } of attachments) this.#owned.delete(attachment);
  }

  /**
   * The owned files that none of `kept` names, which are no longer owned afterwards: nothing in
   * the queue holds them any more, so they are the caller's to delete.
   */
  takeOrphans(kept: readonly StoredAttachment[]): AttachmentRef[] {
    const named = new Set(kept.map(({ attachment }) => attachment));
    const orphans = [...this.#owned].filter((ref) => !named.has(ref));

    for (const ref of orphans) this.#owned.delete(ref);

    return orphans;
  }
}
