import { StoreError } from '@sheavly/core/errors/store.errors';
import type { ChannelEntry } from '@sheavly/core/store/store.types';
import { counterOfNodeId } from '@sheavly/protocol/node/node-id.utils';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import { describe, expect, it } from 'vitest';
import { NodeIds } from '../node-ids.service.js';
import { UNREADABLE_NODE_ID_GUARD } from '../nodes.constants.js';

const id = conversationIdSchema.parse('00000000-0000-4000-8000-0000000000e2');

/** A store holding one channel, opened, for each name. */
async function storeWith(...names: string[]) {
  const store = new MemoryConversationStore();

  for (const channel of names) {
    const opened: ChannelEntry = {
      channel,
      cursor: 's0',
      at: 1,
      type: 'opened',
      node: { id: channel, title: 'x' },
    };

    await store.channel({ id, channel }).append(opened);
  }

  return store;
}

const nextNumber = (ids: NodeIds, kind = 'command') => counterOfNodeId(ids.next(kind));

describe('the node numbers a reopened conversation goes on from', () => {
  it('start past the highest a stored channel names, whatever its letter', async () => {
    const store = await storeWith('a3', 'c12', 's5');

    expect(nextNumber(await NodeIds.readStored({ store, id }))).toBe(13);
  });

  it('count the ids the tree channel holds, for a node that keeps no channel of its own', async () => {
    const store = await storeWith('a3');
    const ids = await NodeIds.readStored({ store, id, known: ['x20', 'c4'] });

    expect(ids.next('notes.sync')).toBe('x21');
  });

  it('count a stored id of the earlier form, and the conversation’s own channels, for none', async () => {
    const store = await storeWith(
      'tree',
      'usage',
      '3f2b8c1e-5d4a-4e7b-9c0d-1a2b3c4d5e6f',
      'node-1',
    );

    expect(nextNumber(await NodeIds.readStored({ store, id }))).toBe(1);
  });

  it('start at 1 for a conversation with nothing stored', async () => {
    const ids = await NodeIds.readStored({ store: new MemoryConversationStore(), id });

    expect(ids.next('agent')).toBe('a1');
  });

  it('start far past the ids it knows when the store cannot list the channels', async () => {
    const store = {
      channels: () =>
        Promise.reject(new StoreError({ reason: 'failed', message: 'the disk is gone' })),
    };
    const ids = await NodeIds.readStored({ store, id, known: ['c9'] });

    expect(nextNumber(ids)).toBe(9 + UNREADABLE_NODE_ID_GUARD + 1);
  });

  it('leave no number for a node when a stored channel already holds the last one', async () => {
    const store = await storeWith('a999999999999999');
    const ids = await NodeIds.readStored({ store, id });

    expect(() => ids.next('agent')).toThrow(expect.objectContaining({ reason: 'ids_exhausted' }));
  });

  it('are not hidden when the store fails in a way that is no store error', async () => {
    const store = { channels: () => Promise.reject(new TypeError('a bug')) };

    await expect(NodeIds.readStored({ store, id })).rejects.toThrow(TypeError);
  });
});
