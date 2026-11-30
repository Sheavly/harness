import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import { reply, testApi } from '../../testing/api.fake.js';

const titled = z.looseObject({ id: z.string(), title: z.string() });
const listed = z.object({ conversations: z.array(titled) });

/** A conversation kept in a store, and a request that reads it as a client does. */
async function kept() {
  const api = testApi(
    { 'Fix the login bug\nand then more': [reply('ok')] },
    new MemoryConversationStore(),
  );
  const id = await api.start();
  const json = async (path: string, init?: Parameters<typeof api.request>[1]) =>
    (await api.request(path, init)).json();

  return { ...api, id, json };
}

describe('a conversation’s title over HTTP', () => {
  it('is "Chat" (the title the app gave it) until a prompt, on every route that returns it', async () => {
    const { id, json } = await kept();

    expect(listed.parse(await json('/conversations')).conversations).toMatchObject([
      { id, title: 'Chat' },
    ]);
    expect(titled.parse(await json(`/conversations/${id}`)).title).toBe('Chat');
  });

  it('is the first line of the first prompt on GET /conversations, GET /conversations/{id} and QUERY /stored-conversations', async () => {
    const { id, json, runOf } = await kept();

    for await (const _frame of runOf({ id, text: 'Fix the login bug\nand then more' }));

    expect(listed.parse(await json('/conversations')).conversations).toMatchObject([
      { id, title: 'Fix the login bug' },
    ]);
    expect(titled.parse(await json(`/conversations/${id}`)).title).toBe('Fix the login bug');
    await vi.waitFor(async () => {
      expect(
        listed.parse(await json('/stored-conversations', { method: 'QUERY', body: {} }))
          .conversations,
      ).toMatchObject([{ id, title: 'Fix the login bug' }]);
    });
  });

  it('can be searched for in QUERY /stored-conversations by the words of the first prompt', async () => {
    const { id, json, runOf } = await kept();

    for await (const _frame of runOf({ id, text: 'Fix the login bug\nand then more' }));

    await vi.waitFor(async () => {
      const search = async (text: string) =>
        listed.parse(
          await json('/stored-conversations', { method: 'QUERY', body: { search: text } }),
        ).conversations;

      expect(await search('LOGIN')).toHaveLength(1);
      expect(await search('and then more')).toHaveLength(0);
    });
  });
});
