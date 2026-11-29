import { describe, expect, it } from 'vitest';
import { StoreError } from '@sheavly/core/errors/store.errors';
import type { ChannelMigrations } from '@sheavly/core/store/store.types';
import { ITEM_CHANNEL_FORMAT } from '@sheavly/protocol/channel/channel.constants';
import { isConversationChannel } from '@sheavly/protocol/channel/channel.utils';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { withReplace } from '@sheavly/runtime/testing/flaky-migration.fake';
import { readChannel } from '@sheavly/runtime/testing/stored-channels.fake';
import { collect } from '@sheavly/testing/fetch/fake-fetch.fake';
import { announcedFailures } from '../../testing/announced-failures.fake.js';
import { say, scriptedConversations } from '../../testing/conversations.fake.js';
import { EarlierFormStore } from '../../testing/earlier-form-store.fake.js';
import { ranOnePrompt } from '../../testing/stored-conversation.fake.js';

/** What a stored channel's migration is refused with: its message holds text that must not reach a client. */
const REFUSAL = new StoreError({
  reason: 'failed',
  message: 'disk gone at /private/secret-folder',
});

/** A store whose replacement of the channels is refused, when `refuse` is set. */
class RefusingStore extends EarlierFormStore {
  refuse: Error | undefined;

  override migrateChannels(id: ConversationId): ChannelMigrations {
    const real = super.migrateChannels(id);

    return withReplace({
      real,
      replace: async (channels) => {
        if (this.refuse) throw this.refuse;

        await real.replace({ channels });
      },
    });
  }
}

/** A conversation the release before items ran and left open, and a host of this release on its store. */
async function stoppedEarlierConversation() {
  const store = new RefusingStore();
  const { id } = await ranOnePrompt(store);

  store.earlier = false;

  const next = scriptedConversations({ store, replies: [say('two')] });
  const [old = ''] = (await store.channels(id)).filter((name) => !isConversationChannel(name));

  return { store, id, old, conversations: next.conversations };
}

/** Stores an agent channel the transform cannot read (a numbered channel's node with a byte cursor). */
async function putUnreadableAgent(params: {
  store: RefusingStore;
  id: ConversationId;
  channel: string;
}) {
  const { store, id, channel } = params;
  const log = store.channel({ id, channel });

  await log.append({
    channel,
    cursor: 'b0',
    at: 1,
    type: 'opened',
    node: { id: channel, kind: 'agent' },
  });
  await log.append({ channel, cursor: 'b0', at: 2, type: 'closed' });
}

describe('reopening a conversation stored in the earlier form', () => {
  it('moves its agent channels to the item form before the repair, once', async () => {
    const { store, id, old, conversations } = await stoppedEarlierConversation();

    await conversations.reopen(id);

    const migrated = await readChannel({ store, id, channel: old });

    expect(migrated[0]).toMatchObject({ type: 'opened', format: ITEM_CHANNEL_FORMAT });
    expect(migrated.find((entry) => entry.type === 'item')).toMatchObject({
      item: { kind: 'message', text: 'one' },
    });
    // The repair came after: it closed the channel as lost, in the item form.
    expect(migrated.at(-1)).toMatchObject({ type: 'closed', state: 'lost' });
    expect(await store.migrateChannels(id).originals()).toEqual([old]);
    expect(await announcedFailures({ conversations, id })).toEqual([]);

    // Closed and opened again: there is nothing left to move, and nothing changes.
    await conversations.close(id);

    const settled = await readChannel({ store, id, channel: old });

    await conversations.reopen(id);

    expect(await readChannel({ store, id, channel: old })).toEqual(settled);
    expect(await store.migrateChannels(id).originals()).toEqual([old]);
    expect(await announcedFailures({ conversations, id })).toEqual([]);
  });

  it('reopens when the migration fails, serves the channel as it was, and says so once without the store’s text', async () => {
    const { store, id, old, conversations } = await stoppedEarlierConversation();

    store.refuse = REFUSAL;

    expect(await conversations.reopen(id)).toBe(id);

    const heard = await announcedFailures({ conversations, id });
    const earlier = await readChannel({ store, id, channel: old });

    expect(heard).toEqual([
      'The stored node channels could not be moved to the item form (failed), so they are read as they were; the next open tries again',
    ]);
    expect(heard.join()).not.toContain('secret-folder');
    expect(earlier[0]).not.toHaveProperty('format');
    expect(await store.migrateChannels(id).originals()).toEqual([]);

    // The conversation goes on, and the next open, with the disk mended, does the migration.
    await collect((await conversations.send({ id, prompt: { text: 'again' } })).events);
    await conversations.close(id);

    store.refuse = undefined;
    await conversations.reopen(id);

    expect(await readChannel({ store, id, channel: old })).toSatisfy(
      (entries: Awaited<ReturnType<typeof readChannel>>) =>
        entries[0]?.format === ITEM_CHANNEL_FORMAT,
    );
    expect(await store.migrateChannels(id).originals()).toEqual([old]);
  });

  it('reopens when the migration throws an error that is not a StoreError, and announces a fixed sentence once', async () => {
    const { store, id, old, conversations } = await stoppedEarlierConversation();

    store.refuse = new TypeError('cannot read /private/secret-folder of undefined');

    expect(await conversations.reopen(id)).toBe(id);

    const heard = await announcedFailures({ conversations, id });

    expect(heard).toEqual([
      'The stored channels could not be migrated, so the conversation is served in the earlier form; the next open tries again',
    ]);
    expect(heard.join()).not.toContain('secret-folder');
    expect(heard.join()).not.toContain('undefined');
    expect((await readChannel({ store, id, channel: old }))[0]).not.toHaveProperty('format');
  });

  it('says once, with a count, that channels could not be read and were left as they were', async () => {
    const { store, id, conversations } = await stoppedEarlierConversation();

    await putUnreadableAgent({ store, id, channel: 'broken-1' });
    await putUnreadableAgent({ store, id, channel: 'broken-2' });
    await conversations.reopen(id);

    expect(await announcedFailures({ conversations, id })).toEqual([
      '2 stored node channels could not be read, so they were left in the earlier form',
    ]);
    expect((await readChannel({ store, id, channel: 'broken-1' }))[0]).not.toHaveProperty('format');
  });

  it('is not done by listing the stored conversations: only a reopen does it', async () => {
    const { store, id, old, conversations } = await stoppedEarlierConversation();

    expect(await conversations.listStored()).toHaveLength(1);

    expect((await readChannel({ store, id, channel: old }))[0]).not.toHaveProperty('format');
    expect(await store.migrateChannels(id).originals()).toEqual([]);
  });
});
