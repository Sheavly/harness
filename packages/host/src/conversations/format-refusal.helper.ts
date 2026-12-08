import type { ConversationFormatError } from '@sheavly/core/errors/format.errors';
import { ConversationsError } from '../errors/conversations.errors.js';

/**
 * A conversation the store refused for the form it is stored in (a version newer than this program
 * reads, a version file that cannot be used, an upgrade that failed) as the host answers it:
 * `storage_failed` with the refusal's own message, which is one line naming the conversation by id
 * and never a path or stored text, so a person is told what to do. The refusal is the cause.
 */
export function refusedForFormat(failure: ConversationFormatError): ConversationsError {
  return new ConversationsError({
    reason: 'storage_failed',
    message: failure.message,
    cause: failure,
  });
}
