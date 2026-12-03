import type { ServerErrorCode } from '@sheavly/protocol/server/server.types';
import { ATTACHMENT_REFUSAL_CODES } from '../errors/attachment-refused.constants.js';
import { AttachmentRefusedError } from '../errors/attachment-refused.errors.js';
import { RefusedError } from '../errors/client.errors.js';

/** Whether `code` is one of the ways a file is refused. */
function isAttachmentRefusal(
  code: ServerErrorCode | undefined,
): code is (typeof ATTACHMENT_REFUSAL_CODES)[number] {
  return ATTACHMENT_REFUSAL_CODES.some((known) => known === code);
}

/**
 * The error for a refused request: `AttachmentRefusedError` when the code says a file was refused,
 * else a plain `RefusedError` with whatever code the body had.
 */
export function refusalError(params: {
  status: number;
  code: ServerErrorCode | undefined;
  message: string;
}): RefusedError {
  const { status, code, message } = params;

  if (isAttachmentRefusal(code)) {
    return new AttachmentRefusedError({ status, reason: code, message });
  }

  return new RefusedError({ status, code, message });
}
