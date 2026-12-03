import type { NewChannel } from '@sheavly/core/store/store.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { collect } from '@sheavly/testing/fetch/fake-fetch.fake';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import type { StoredChannelsProblem } from '../conversations/conversations.types.js';
import { say, scriptedConversations } from './conversations.fake.js';

/**
 * Test-only: a store that counts what only the migration of a conversation stored before the
 * channel layout does (`createChannels` and the history read for it), and refuses the set when
 * `refuse` is set.
 */
export class PreChannelStore extends MemoryConversationStore {
  /** What `createChannels` is refused with; none lets it through. */
  refuse: Error | undefined;
  creates = 0;
  historyReads = 0;

  override async createChannels(params: { id: ConversationId; channels: readonly NewChannel[] }) {
    this.creates += 1;

    if (this.refuse) throw this.refuse;

    return super.createChannels(params);
  }

  override userMessagesForMigration(id: ConversationId) {
    this.historyReads += 1;

    return super.userMessagesForMigration(id);
  }
}

/**
 * Test-only: a conversation as the releases before the channel layout left it: the index, the
 * stream and the main history of a real conversation that answered `prompts` (`one`, `two`...), and
 * no channel. A second host on that store is `conversations`, with `problems` collecting what a
 * reopen tells the app.
 */
export async function preChannelConversation(params: { prompts?: number } = {}) {
  const { prompts = 1 } = params;
  const replies = ['one', 'two', 'three'].slice(0, prompts).map((text) => say(text));
  const source = new MemoryConversationStore();
  const first = scriptedConversations({ store: source, replies });
  const id = await first.conversations.start();

  for (let prompt = 0; prompt < prompts; prompt += 1) {
    await collect(
      (await first.conversations.send({ id, prompt: { text: `ask ${String(prompt)}` } })).events,
    );
  }

  await first.conversations.close(id);

  const store = new PreChannelStore();
  const stored = (await source.list()).find((each) => each.id === id);

  if (!stored) throw new Error('the conversation was not kept');

  await store.writeIndex({ ...stored, status: 'closed' });

  for await (const entry of source.entries(id).read()) await store.entries(id).append(entry);

  for await (const record of source.history({ id }).read()) {
    await store.history({ id }).append([record]);
  }

  const problems: StoredChannelsProblem[] = [];
  const { conversations } = scriptedConversations({
    store,
    replies: [say('again')],
    onStoredChannelsProblem: (problem) => problems.push(problem),
  });

  return { store, id, conversations, problems };
}
