import path from 'node:path';
import type { LegacyStreamEntry } from '@sheavly/runtime/format-steps/stream-to-channels/stream-form.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { sessionIdSchema } from '@sheavly/protocol/session/session.validator';
import { appendJsonLine } from '../jsonl-file/jsonl-file.helper.js';
import { STREAM_FILE } from '../conversation-store/conversation-store.constants.js';
import { conversationFolder } from '../conversation-store/conversation-store.utils.js';

/** Test-only: a stream entry with this `seq`, a text delta from the main session. */
export const streamEntry = (seq: number): LegacyStreamEntry => ({
  seq,
  at: 0,
  sessionId: sessionIdSchema.parse('main'),
  kind: 'event',
  event: { seq, type: 'text_delta', text: `t${String(seq)}` },
});

/**
 * Test-only: gives conversation `id`, kept in `conversations` (the folder its store lists), a
 * `stream.jsonl` of the earlier form holding `lines`, one each and as they are: a test can write a
 * line a current release refuses (a retired event) as well as a valid entry. The store has no
 * writer of this file, since nothing but a conversation from before the channels has one.
 */
export async function seedLegacyStream(params: {
  conversations: string;
  id: ConversationId;
  lines: readonly unknown[];
}): Promise<void> {
  const file = path.join(
    conversationFolder({ conversations: params.conversations, id: params.id }),
    STREAM_FILE,
  );

  for (const line of params.lines) await appendJsonLine({ file, value: line });
}
