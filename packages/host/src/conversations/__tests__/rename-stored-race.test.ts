import { describe, expect, it } from 'vitest';
import { renameInProgress, storedInGatedStore as stored } from '../../testing/stored-race.fake.js';
import { everywhere, titlesOf } from '../../testing/titles.fake.js';

/** Lets every promise that can settle without waiting for a held call do so. */
const settle = async () => new Promise<void>((resolve) => setTimeout(resolve, 5));

describe('Conversations.renameStored and a rename of the same id', () => {
  it('runs two in turn: the last asked wins and both succeed', async () => {
    const { id, conversations, held, renaming: first } = await renameInProgress('first name');
    const second = conversations.renameStored({ id, title: 'second name' });

    await settle();
    expect((await conversations.listStored())[0]?.title).not.toBe('second name');
    held.release();

    await Promise.all([first, second]);

    expect((await conversations.listStored())[0]).toMatchObject({
      title: 'second name',
      titleSource: 'user',
    });
  });

  it('lets the next one run when the one before it failed', async () => {
    const { store, id, conversations, held, renaming } = await renameInProgress('first name');
    const refused = expect(renaming).rejects.toMatchObject({ reason: 'storage_failed' });
    const second = conversations.renameStored({ id, title: 'second name' });

    store.failWith(new Error('EIO'));
    held.release();

    // The second one's store call is held, so it reaches the store only once the first has failed.
    const secondHeld = store.hold('rename');

    await refused;
    store.failWith(undefined);
    secondHeld.release();
    await second;

    expect((await conversations.listStored())[0]?.title).toBe('second name');
  });
});

describe('Conversations.renameStored and a reopen of the same id', () => {
  it('has a reopen that arrives during the rename wait for it and show the new title', async () => {
    const { id, conversations, held, renaming } = await renameInProgress('Chosen during');
    const reopening = conversations.reopen(id);

    await settle();
    expect(conversations.list()).toEqual([]);
    held.release();
    await Promise.all([renaming, reopening]);

    expect(await titlesOf({ conversations, id })).toEqual(everywhere('Chosen during'));
  });

  it('has a reopen wait for the last of two renames', async () => {
    const { id, conversations, held, renaming: first } = await renameInProgress('first name');
    const second = conversations.renameStored({ id, title: 'second name' });
    const reopening = conversations.reopen(id);

    held.release();
    await Promise.all([first, second, reopening]);

    expect(await titlesOf({ conversations, id })).toEqual(everywhere('second name'));
  });

  it('refuses a rename that arrives while the reopen is waiting for another', async () => {
    const { id, conversations, held, renaming } = await renameInProgress('Chosen during');
    const reopening = conversations.reopen(id);

    await expect(conversations.renameStored({ id, title: 'too late' })).rejects.toMatchObject({
      reason: 'conversation_live',
    });
    held.release();
    await Promise.all([renaming, reopening]);

    expect((await titlesOf({ conversations, id })).session).toBe('Chosen during');
  });
});

describe('Conversations.renameStored and a delete of the same id', () => {
  it('lets a delete that began first finish, and the rename then finds nothing', async () => {
    const { store, id, conversations } = await stored();
    const held = store.hold('delete');
    const deleting = conversations.deleteStored(id);

    await held.reached;

    const renaming = conversations.renameStored({ id, title: 'too late' });
    const refused = expect(renaming).rejects.toMatchObject({ reason: 'not_found' });

    held.release();
    await deleting;
    await refused;

    expect(await store.list()).toEqual([]);
  });

  it('lets a rename that began first finish, and the delete then removes it', async () => {
    const { store, id, conversations, held, renaming } = await renameInProgress('Chosen first');
    const deleting = conversations.deleteStored(id);

    await settle();
    expect(await store.list()).toHaveLength(1);
    held.release();
    await Promise.all([renaming, deleting]);

    expect(await store.list()).toEqual([]);
    await expect(conversations.reopen(id)).rejects.toMatchObject({ reason: 'not_found' });
  });
});
