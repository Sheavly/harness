import { describe, expect, it } from 'vitest';
import { hostTellingProblems } from '../../testing/conversations.fake.js';
import { FormatRefusingStore } from '../../testing/format-refusing-store.fake.js';
import { keptConversation } from '../../testing/stored-conversation.fake.js';

/** A kept conversation whose store now refuses it for being stored in a newer form. */
async function refusedConversation() {
  const { store, id } = await keptConversation(new FormatRefusingStore());
  const { conversations, problems } = hostTellingProblems(store);

  store.refuseNewerForm();

  return { id, conversations, problems, line: FormatRefusingStore.lineFor(id) };
}

describe('a stored conversation the store refuses for its form', () => {
  it('is not reopened: the host answers storage_failed with the refusal’s one line', async () => {
    const { id, conversations, line } = await refusedConversation();

    await expect(conversations.reopen(id)).rejects.toMatchObject({
      name: 'ConversationsError',
      reason: 'storage_failed',
      message: line,
    });
  });

  it('is not told as a migration that failed, and is not opened as if it had no channels', async () => {
    const { id, conversations, problems } = await refusedConversation();

    await expect(conversations.reopen(id)).rejects.toMatchObject({ reason: 'storage_failed' });
    expect(problems).toEqual([]);
    expect(() => conversations.get(id)).toThrow();
  });

  it('is not migrated, and the answer is the same line', async () => {
    const { id, conversations, line } = await refusedConversation();

    await expect(conversations.migrateStored(id)).rejects.toMatchObject({
      reason: 'storage_failed',
      message: line,
    });
  });

  it('is not renamed, and the answer is the same line', async () => {
    const { id, conversations, line } = await refusedConversation();

    await expect(conversations.renameStored({ id, title: 'a title' })).rejects.toMatchObject({
      reason: 'storage_failed',
      message: line,
    });
  });

  it('is still listed, since a listing reads the index only', async () => {
    const { id, conversations } = await refusedConversation();

    expect((await conversations.listStored()).map((each) => each.id)).toEqual([id]);
  });
});
