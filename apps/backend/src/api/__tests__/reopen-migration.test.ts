import { describe, expect, it } from 'vitest';
import { ITEM_CHANNEL_FORMAT } from '@sheavly/protocol/channel/channel.constants';
import { isConversationChannel } from '@sheavly/protocol/channel/channel.utils';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import { EarlierFormStore } from '@sheavly/host/testing/earlier-form-store.fake';
import { readChannel } from '@sheavly/runtime/testing/stored-channels.fake';
import { reply, testApi } from '../../testing/api.fake.js';

describe('reopening a conversation stored before items, over HTTP', () => {
  it('moves its agent channels to the item form, and the conversation goes on', async () => {
    const store = new EarlierFormStore();
    const first = testApi({ hi: [reply('hello')] }, store);
    const id = conversationIdSchema.parse(await first.start());

    for await (const _frame of first.runOf({ id, text: 'hi' })) {
      // Drain the run so its reply is stored.
    }

    await first.conversations.get(id).harness.nodeChannels?.flush();
    await first.conversations.close(id);

    const [old = ''] = (await store.channels(id)).filter((name) => !isConversationChannel(name));
    const before = await readChannel({ store, id, channel: old });

    // The server that wrote it is gone; this one is the release with items.
    store.earlier = false;

    const second = testApi({ again: [reply('again')] }, store);
    const reopened = await second.request(`/stored-conversations/${id}/reopen`, { method: 'POST' });

    expect(reopened.status).toBe(200);
    expect(before[0]).not.toHaveProperty('format');
    expect(before.some((entry) => entry.type === 'event')).toBe(true);

    const migrated = await readChannel({ store, id, channel: old });

    const [opened, ...rest] = migrated;

    expect(opened?.format).toBe(ITEM_CHANNEL_FORMAT);
    expect(rest.some((entry) => entry.type === 'item')).toBe(true);
    expect(await store.migrateChannels(id).originals()).toEqual([old]);

    for await (const _frame of second.runOf({ id, text: 'again' })) {
      // The reopened conversation takes its next prompt.
    }
  });
});
