import { RefusedError } from './client.errors.js';
import type { ATTACHMENT_REFUSAL_CODES } from './attachment-refused.constants.js';

/**
 * The backend refused a file (`RefusedError`, so a caller that handles every refusal still does),
 * and `reason` says which way, narrowed from `code`: `payload_too_large` (the body is over what
 * the route reads), `unsupported_type` (no attachment type takes its media type),
 * `invalid_attachment` (the bytes are not that type, or the message holds too much) or
 * `quota_exceeded` (the conversation holds as much as it may: nothing smaller helps).
 */
export class AttachmentRefusedError extends RefusedError {
  override name = 'AttachmentRefusedError';
  readonly reason: (typeof ATTACHMENT_REFUSAL_CODES)[number];

  constructor(params: {
    status: number;
    reason: (typeof ATTACHMENT_REFUSAL_CODES)[number];
    message: string;
  }) {
    const { status, reason, message } = params;

    super({ status, code: reason, message });
    this.reason = reason;
  }
}
