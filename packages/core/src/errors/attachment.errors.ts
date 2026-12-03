/** Why an attachment could not be stored, found, read or understood. */
type AttachmentFailure =
  /** No such attachment in this conversation: never stored, deleted, or belonging to another conversation. */
  | 'not_found'
  /** Storage failed; see `cause`. */
  | 'unavailable'
  /** The conversation already holds as much as it may; this attachment is not kept. */
  | 'quota_exceeded'
  /** No attachment type of this run takes the media type. */
  | 'unsupported_type'
  /** The bytes are not the file their media type says, or are too large or empty to keep. */
  | 'invalid_attachment';

/**
 * An attachment could not be stored, found, read or understood. The message says what to do next,
 * in words a model or a person can act on. Nothing partial is ever returned as if it were whole.
 */
export class AttachmentError extends Error {
  override name = 'AttachmentError';
  readonly reason: AttachmentFailure;

  constructor(params: { reason: AttachmentFailure; message: string; cause?: unknown }) {
    const { reason, message, cause } = params;

    super(message, { cause });
    this.reason = reason;
  }
}
