import { ConversationFormatError } from '@sheavly/core/errors/format.errors';
import { ConversationsError } from '../errors/conversations.errors.js';

/**
 * Runs `read`, the first read of a stored conversation (which is what makes the store make it
 * current), and answers a refusal for its form as `refusedForFormat` does; anything else it throws
 * passes through as it is.
 */
export async function refusingForFormat<T>(read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (caughtError) {
    if (caughtError instanceof ConversationFormatError) throw refusedForFormat(caughtError);

    throw caughtError;
  }
}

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
