import type { Conversations } from '@sheavly/host/conversations/conversations.service';
import type { UploadReads } from './testing.types.js';

/**
 * Test-only: has `conversations` tell, as uploads come, when each one's body read starts and how it
 * ends, so a test waits for those (a positive condition) instead of sleeping and asserting that
 * nothing happened. Changes `conversations` in place.
 */
export function watchUploadReads(conversations: Conversations): UploadReads {
  const reads: UploadReads = { started: 0, outcomes: [] };
  const upload = conversations.uploadAttachment.bind(conversations);

  conversations.uploadAttachment = (params) =>
    upload({
      ...params,
      read: async () => {
        reads.started += 1;

        try {
          const bytes = await params.read();

          reads.outcomes.push('read');

          return bytes;
        } catch (caughtError) {
          reads.outcomes.push('failed');

          throw caughtError;
        }
      },
    });

  return reads;
}
