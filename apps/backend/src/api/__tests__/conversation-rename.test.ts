import { z } from 'zod';
import { describe, expect, it, vi } from 'vitest';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import { reply, testApi } from '../../testing/api.fake.js';

const titled = z.looseObject({ title: z.string(), id: z.string() });
const listed = z.object({ conversations: titled.array() });
const stored = z.object({
  conversations: z.array(
    z.looseObject({ id: z.string(), title: z.string(), titleSource: z.string() }),
  ),
});
const SECRET = 'hunter2-private-title';

async function kept() {
  const api = testApi({ 'first prompt': [reply('ok')] }, new MemoryConversationStore());
  const id = await api.start();
  const rename = (title: unknown, at = id) =>
    api.request(`/conversations/${at}/title`, { method: 'PUT', body: { title } });
  const json = async (path: string, init?: Parameters<typeof api.request>[1]) =>
    (await api.request(path, init)).json();
  const titleInList = async () =>
    listed.parse(await json('/conversations')).conversations.find((each) => each.id === id)?.title;

  return { ...api, id, rename, json, titleInList };
}

describe('PUT /conversations/{id}/title', () => {
  it('answers 204 and the title is on the list, the details and the stored conversations', async () => {
    const { id, rename, json } = await kept();
    const response = await rename('My own name');

    expect(response.status).toBe(204);
    expect(await response.text()).toBe('');
    expect(listed.parse(await json('/conversations')).conversations).toMatchObject([
      { id, title: 'My own name' },
    ]);
    expect(titled.parse(await json(`/conversations/${id}`)).title).toBe('My own name');
    await vi.waitFor(async () => {
      expect(
        stored.parse(await json('/stored-conversations', { method: 'QUERY', body: {} }))
          .conversations,
      ).toMatchObject([{ id, title: 'My own name', titleSource: 'user' }]);
    });
  });

  it('is not replaced by the first prompt', async () => {
    const { id, rename, json, runOf } = await kept();

    await rename('Chosen first');
    for await (const _frame of runOf({ id, text: 'first prompt' }));

    expect(titled.parse(await json(`/conversations/${id}`)).title).toBe('Chosen first');
  });

  it('survives closing and reopening the conversation', async () => {
    const { id, rename, json, request } = await kept();

    await rename('Survives a reopen');
    await vi.waitFor(async () => {
      expect(
        stored.parse(await json('/stored-conversations', { method: 'QUERY', body: {} }))
          .conversations[0]?.titleSource,
      ).toBe('user');
    });
    expect((await request(`/conversations/${id}`, { method: 'DELETE' })).status).toBe(204);
    expect((await request(`/stored-conversations/${id}/reopen`, { method: 'POST' })).status).toBe(
      200,
    );
    expect(titled.parse(await json(`/conversations/${id}`)).title).toBe('Survives a reopen');
  });

  const refused: [string, string][] = [
    ['a newline', `${SECRET}\nsecond line`],
    ['an escape sequence', `${SECRET}\u001b[31mred`],
    ['a blank title', '   '],
    ['an over-long title', `${SECRET}${'x'.repeat(80)}`],
    ['only default-ignorable characters', '\u1160\u034f\ufe0f'],
  ];

  it.each(refused)(
    'refuses %s as bad_request, never says the title, and changes nothing',
    async (_name, title) => {
      const { rename, titleInList } = await kept();
      const before = await titleInList();
      const response = await rename(title);
      const body = await response.text();

      expect(response.status).toBe(400);
      expect(JSON.parse(body)).toMatchObject({ error: { code: 'bad_request' } });
      expect(body).not.toContain(SECRET);
      expect(await titleInList()).toBe(before);
    },
  );

  it('refuses a title that is not a string as bad_request', async () => {
    const { rename } = await kept();
    const response = await rename(7);

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: 'bad_request' } });
  });

  it('answers 404 not_found for a conversation that is not there, and for a malformed id', async () => {
    const { rename } = await kept();

    for (const at of ['00000000-0000-4000-8000-0000000000ff', 'nope', '..']) {
      const response = await rename('a name', at);

      expect(response.status, at).toBe(404);
      expect(await response.json(), at).toMatchObject({ error: { code: 'not_found' } });
    }
  });

  it('answers 401 without the bearer token, and changes nothing', async () => {
    const { app, id, titleInList } = await kept();
    const before = await titleInList();
    const options = (headers: Record<string, string>) => ({
      method: 'PUT',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify({ title: 'no token' }),
    });

    expect((await app.request(`/conversations/${id}/title`, options({}))).status).toBe(401);
    expect(
      (await app.request(`/conversations/${id}/title`, options({ authorization: 'Bearer wrong' })))
        .status,
    ).toBe(401);
    expect(await titleInList()).toBe(before);
  });
});
