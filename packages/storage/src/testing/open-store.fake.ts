import path from 'node:path';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import type { FileProblem } from '../listing/listing.types.js';
import { FileConversationStore } from '../conversation-store/conversation-store.service.js';

/** Test-only: a second conversation id, beside the `CONVERSATION` of the store contract. */
export const OTHER = conversationIdSchema.parse('00000000-0000-4000-8000-000000000002');

/** Test-only: the first record of a history log. */
export const firstRecord = () => ({ seq: 0, entry: { role: 'user' as const, content: 'hi' } });

/** Test-only: a store on `folder`, the folder its conversations are kept in, and the problems it told. */
export function openStore(folder: string) {
  const problems: FileProblem[] = [];
  const store = new FileConversationStore({
    folder,
    onProblem: (problem) => problems.push(problem),
  });

  return { store, problems, conversations: path.join(folder, 'conversations') };
}
