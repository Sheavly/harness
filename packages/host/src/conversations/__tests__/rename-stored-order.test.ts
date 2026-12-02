import { describe, expect, it } from 'vitest';
import {
  drain,
  renameInProgress,
  storedInGatedStore,
  watch,
} from '../../testing/stored-race.fake.js';

describe('Conversations: a rename queued behind another, and a delete of the same id', () => {
  it('settles the two renames, the delete and a later reopen, and leaves nothing stored', async () => {
    const { store, id, conversations, held, renaming } = await renameInProgress('first name');
    const first = watch(renaming);
    const second = watch(conversations.renameStored({ id, title: 'second name' }));
    const deleting = watch(conversations.deleteStored(id));
    const deleteHeld = store.hold('delete');

    held.release();
    await deleteHeld.reached;

    const reopening = watch(conversations.reopen(id));

    deleteHeld.release();
    await drain();

    expect(first.outcome()).toBe('resolved');
    expect(second.outcome()).toBe('resolved');
    expect(deleting.outcome()).toBe('resolved');
    expect(reopening.outcome()).toBe('rejected:not_found');
    expect(await store.list()).toEqual([]);
  });

  it('shares one run between two deletes while a rename is queued, and settles all', async () => {
    const { store, id, conversations, held, renaming } = await renameInProgress('first name');
    const outcomes = [
      watch(renaming),
      watch(conversations.renameStored({ id, title: 'second name' })),
      watch(conversations.deleteStored(id)),
      watch(conversations.deleteStored(id)),
    ];

    held.release();
    await drain();

    expect(outcomes.map((watched) => watched.outcome())).toEqual(Array(4).fill('resolved'));
    expect(await store.list()).toEqual([]);
  });

  it('runs a rename and a delete called in the same tick in the order they were called', async () => {
    const { store, id, conversations } = await storedInGatedStore();
    const renaming = watch(conversations.renameStored({ id, title: 'Chosen' }));
    const deleting = watch(conversations.deleteStored(id));

    await drain();

    expect(renaming.outcome()).toBe('resolved');
    expect(deleting.outcome()).toBe('resolved');
    expect(await store.list()).toEqual([]);
  });

  it('has a delete called before a rename in the same tick go first: the rename finds nothing', async () => {
    const { store, id, conversations } = await storedInGatedStore();
    const deleting = watch(conversations.deleteStored(id));
    const renaming = watch(conversations.renameStored({ id, title: 'Too late' }));

    await drain();

    expect(deleting.outcome()).toBe('resolved');
    expect(renaming.outcome()).toBe('rejected:not_found');
    expect(await store.list()).toEqual([]);
  });
});
