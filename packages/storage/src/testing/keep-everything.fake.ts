import { readdir } from 'node:fs/promises';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { logOf, newChannel } from '@sheavly/testing/store/channel-set-contract.fake';
import { READER, indexOf } from '@sheavly/testing/store/store-contract.fake';
import type { FileConversationStore } from '../conversation-store/conversation-store.service.js';
import { firstRecord } from './open-store.fake.js';

/** Test-only: every file and folder under `root`, as paths relative to it, sorted. */
export async function everythingUnder(root: string): Promise<string[]> {
  return (await readdir(root, { recursive: true })).sort();
}

/**
 * Test-only: gives conversation `id` every part a conversation has today: an index, the main
 * history and a sub-agent's, channel entries on two channels, a log line, a queue, a shell
 * document, an output and an attachment. It has no stream: nothing writes one.
 */
export async function keepEverything(params: {
  store: FileConversationStore;
  id: ConversationId;
}): Promise<void> {
  const { store, id } = params;

  await store.writeIndex(indexOf(id, 1));
  await store.history({ id }).append([firstRecord()]);
  await store.history({ id, session: READER }).append([firstRecord()]);
  await store.createChannels({
    id,
    channels: ['main', 'usage'].map((channel) =>
      newChannel({ channel, entries: logOf({ channel, count: 2 }) }),
    ),
  });
  await store.logSink(id)({ level: 'error', event: 'a.failed', time: 1, service: 'x' });
  await store.shell(id).update(() => ({ cwd: '/work' }));
  await store.queue(id).update(() => ({ queued: ['later'] }));

  const output = await store.outputs(id).create();

  output.append('kept output');
  await output.close();

  await store.attachments(id).put({ bytes: Uint8Array.of(1, 2, 3), mediaType: 'text/plain' });
}
