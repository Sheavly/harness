import { describe, expect, it } from 'vitest';
import { useFixedClock } from '@sheavly/testing/clock/fixed-clock.fake';
import { useTempFolders } from '@sheavly/testing/files/temp-folders.fake';
import {
  OTHER_PROFILE,
  closedStoredConversation as closedConversation,
  storedBackend,
  storedListing,
} from '../../testing/stored-routes.fake.js';

const UNKNOWN = '00000000-0000-4000-8000-0000000000ff';
const SECRET = 'hunter2-private-title';

const folders = useTempFolders({ prefix: 'rename-stored-', names: ['app'] });
const clock = useFixedClock();
const backend = async () => storedBackend(folders);

const rename = (params: {
  made: Awaited<ReturnType<typeof backend>>;
  id: string;
  title: unknown;
}) =>
  params.made.call(`/stored-conversations/${params.id}/title`, {
    method: 'PUT',
    body: { title: params.title },
  });

describe('PUT /stored-conversations/:id/title', () => {
  it('renames a closed conversation: 204, listed with the title, as a user title, with its updatedAt', async () => {
    const made = await backend();
    const id = await closedConversation({ made });
    const [before] = await storedListing(made);

    clock.advance(60_000);

    const response = await rename({ made, id, title: 'My own name' });

    expect(response.status).toBe(204);
    expect(await response.text()).toBe('');
    expect(await storedListing(made)).toEqual([
      { ...before, title: 'My own name', titleSource: 'user' },
    ]);
  });

  it('is shown by the conversation once it is reopened, and no prompt replaces it', async () => {
    const made = await backend();
    const id = await closedConversation({ made });

    await made.client.send('renameStoredConversation', { id, body: { title: 'Survives' } });
    await made.client.call('reopenConversation', { id });

    expect((await made.client.call('getConversation', { id })).title).toBe('Survives');
    expect((await made.client.call('listConversations', {})).conversations).toMatchObject([
      { id, title: 'Survives' },
    ]);
    await (
      await made.call(`/conversations/${id}/prompts`, { method: 'POST', body: { text: 'again' } })
    ).text();
    expect((await made.client.call('getConversation', { id })).title).toBe('Survives');
    await made.conversations.closeAll();
  });

  it('finds a conversation kept under another profile and renames it there', async () => {
    const made = await backend();
    const first = await closedConversation({ made });
    const second = await closedConversation({ made, profile: OTHER_PROFILE });

    await made.client.send('renameStoredConversation', { id: second, body: { title: 'Home one' } });

    expect((await storedListing(made)).map(({ id, title }) => ({ id, title })).sort(byId)).toEqual(
      [
        { id: first, title: 'hi' },
        { id: second, title: 'Home one' },
      ].sort(byId),
    );
  });

  it('refuses a live conversation: conflict, naming the live route, and its title stays', async () => {
    const made = await backend();
    const { id } = await made.client.call('startConversation', { body: {} });

    await expect(
      made.client.send('renameStoredConversation', { id, body: { title: SECRET } }),
    ).rejects.toMatchObject({
      name: 'RefusedError',
      status: 409,
      code: 'conversation_live',
      message: expect.stringContaining(`PUT /conversations/${id}/title`) as string,
    });

    expect((await made.client.call('getConversation', { id })).title).not.toBe(SECRET);
    await made.conversations.closeAll();
  });

  it('answers an unknown id and a malformed id as not_found', async () => {
    const made = await backend();

    for (const id of [UNKNOWN, 'not-an-id']) {
      const response = await rename({ made, id, title: 'a name' });

      expect(response.status, id).toBe(404);
      expect(await response.json()).toMatchObject({ error: { code: 'not_found' } });
    }
  });

  it.each([
    ['a title of 81 characters', `${SECRET}${'x'.repeat(81 - SECRET.length)}`],
    ['a control character', `${SECRET}\u001b[31mred`],
    ['a newline', `${SECRET}\nsecond line`],
  ])('refuses %s as bad_request, never says the title, and changes nothing', async (_, title) => {
    const made = await backend();
    const id = await closedConversation({ made });
    const before = await storedListing(made);
    const refused = await made.client
      .send('renameStoredConversation', { id, body: { title } })
      .then(
        () => undefined,
        (caughtError: unknown) => caughtError,
      );

    expect(refused).toMatchObject({ name: 'RefusedError', status: 400, code: 'bad_request' });
    expect(refused).toHaveProperty('message', expect.not.stringContaining(SECRET) as string);
    expect(await storedListing(made)).toEqual(before);
  });

  it('refuses a body that is not a title as bad_request', async () => {
    const made = await backend();
    const id = await closedConversation({ made });
    const response = await rename({ made, id, title: 7 });

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: 'bad_request' } });
  });
});

function byId(a: { id: string }, b: { id: string }): number {
  return a.id < b.id ? -1 : 1;
}
