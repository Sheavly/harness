/**
 * What a fold throws to say the view it holds and the channel's writer have parted (an entry out of
 * order, or for a view it does not hold): following goes on by asking for the view afresh, from
 * `snapshot`. It is never the caller's to see: `followChannelView` handles it, and a fold that
 * counts the times it asks gives up with an `AnswerError` instead.
 */
export class ResyncRequestedError extends Error {
  override name = 'ResyncRequestedError';
  readonly reason: string;

  constructor(params: { reason: string }) {
    super(`The view and the channel have parted (${params.reason}): asking for it afresh`);
    this.reason = params.reason;
  }
}
