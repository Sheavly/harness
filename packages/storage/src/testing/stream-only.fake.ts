import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { story } from '@sheavly/runtime/testing/pre-channel-story.fake';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { first } from '@sheavly/testing/store/channel-entries.fake';
import { indexOf } from '@sheavly/testing/store/store-contract.fake';
import { FileConversationStore } from '../conversation-store/conversation-store.service.js';
import { seedLegacyStream } from './legacy-stream.fake.js';
import type { PlacedStreamOnly } from './stream-only.types.js';

/** Test-only: where `placeStreamOnly` puts its conversation in `workspace`; nothing is written. */
export function streamOnlyPlace(params: {
  workspace: string;
  id?: ConversationId;
}): PlacedStreamOnly {
  const { workspace, id = first } = params;
  const conversations = path.join(workspace, 'conversations');

  return { id, workspace, conversations, folder: path.join(conversations, id) };
}

/**
 * Test-only: puts a conversation stored before the channels in `<workspace>/conversations/<id>/`: an
 * index, the story's stream (`story()`, entries in the earlier form) and its main history as
 * `history.jsonl`, or as the oldest `history.json` array of messages when `oldestHistory`. Written
 * as the releases did, by the earlier-form fakes and the raw store, never by the chain. `ids` is
 * `story`'s: false is a stream from before message ids.
 */
export async function placeStreamOnly(params: {
  workspace: string;
  id?: ConversationId;
  ids?: boolean;
  oldestHistory?: boolean;
}): Promise<PlacedStreamOnly> {
  const { workspace, id = first, ids = true, oldestHistory = false } = params;
  const { conversations, folder } = streamOnlyPlace({ workspace, id });
  const { entries, history } = story({ ids });
  const store = new FileConversationStore({ folder: workspace, onProblem: () => undefined });

  await store.writeIndex(indexOf(id, 1));
  await seedLegacyStream({ conversations, id, lines: entries });

  if (oldestHistory) {
    const messages = history.map(({ entry }) => entry);

    await writeFile(path.join(folder, 'history.json'), JSON.stringify(messages));
  } else {
    await store.history({ id }).append(history);
  }

  return { id, workspace, conversations, folder };
}
