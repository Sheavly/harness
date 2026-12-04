import { describe, expect, it } from 'vitest';
import type { ConversationStore } from '@sheavly/core/store/store.types';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import { CONVERSATION, indexOf } from './store-contract.fake.js';

const OTHER = conversationIdSchema.parse('00000000-0000-4000-8000-000000000002');
const UNKNOWN = conversationIdSchema.parse('00000000-0000-4000-8000-000000000003');

/**
 * Test-only: what `ConversationStore.get` must do in every store. Call it with a `make` that
 * returns a store with nothing in it (a new one for each test).
 */
export function describeStoreGet(params: { name: string; make: () => ConversationStore }) {
  const { name, make } = params;

  describe(`${name} get`, () => {
    it('gives the index entry of the one conversation asked for, as list does', async () => {
      const store = make();

      await store.writeIndex(indexOf(OTHER, 20));
      await store.writeIndex(indexOf(CONVERSATION, 10, 'Mine'));

      expect(await store.get(CONVERSATION)).toEqual(indexOf(CONVERSATION, 10, 'Mine'));
      expect(await store.get(CONVERSATION)).toEqual(
        (await store.list()).find((each) => each.id === CONVERSATION),
      );
    });

    it('answers undefined for a conversation that was never kept, and creates nothing', async () => {
      const store = make();

      await store.writeIndex(indexOf(OTHER, 20));

      expect(await store.get(UNKNOWN)).toBeUndefined();
      expect((await store.list()).map(({ id }) => id)).toEqual([OTHER]);
    });

    it('answers undefined for a deleted conversation', async () => {
      const store = make();

      await store.writeIndex(indexOf(CONVERSATION, 10));
      await store.delete(CONVERSATION);

      expect(await store.get(CONVERSATION)).toBeUndefined();
    });

    it('reflects a rename', async () => {
      const store = make();

      await store.writeIndex(indexOf(CONVERSATION, 10));
      await store.rename({ id: CONVERSATION, title: 'Renamed' });

      expect(await store.get(CONVERSATION)).toMatchObject({ title: 'Renamed' });
    });
  });
}
