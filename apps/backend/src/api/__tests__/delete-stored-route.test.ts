import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { useTempFolders } from '@sheavly/testing/files/temp-folders.fake';
import {
  OTHER_PROFILE,
  closedStoredConversation as closedConversation,
  storedBackend,
  storedListing,
} from '../../testing/stored-routes.fake.js';

const UNKNOWN = '00000000-0000-4000-8000-0000000000ff';

const folders = useTempFolders({ prefix: 'delete-stored-', names: ['app'] });
const home = () => path.join(folders.base, 'sheavly');
const backend = async () => storedBackend(folders);

/** Every file and folder under the backend's home whose path names conversation `id`. */
async function leftOf(id: string): Promise<string[]> {
  return (await readdir(home(), { recursive: true })).filter((each) => each.includes(id));
}

const storedIds = async (made: Awaited<ReturnType<typeof backend>>) =>
  (await storedListing(made)).map((stored) => stored.id);

describe('DELETE /stored-conversations/:id', () => {
  it('removes a closed conversation from disk, and it is no longer listed or reopenable', async () => {
    const made = await backend();
    const id = await closedConversation({ made });

    expect(await leftOf(id)).not.toEqual([]);
    expect(await storedIds(made)).toEqual([id]);

    expect((await made.call(`/stored-conversations/${id}`, { method: 'DELETE' })).status).toBe(204);

    expect(await leftOf(id)).toEqual([]);
    expect(await storedIds(made)).toEqual([]);
    await expect(made.client.call('reopenConversation', { id })).rejects.toMatchObject({
      status: 404,
      code: 'not_found',
    });
  });

  it('finds a conversation kept under another profile and deletes it there', async () => {
    const made = await backend();
    const first = await closedConversation({ made });
    const second = await closedConversation({ made, profile: OTHER_PROFILE });

    await made.client.send('deleteStoredConversation', { id: second });

    expect(await leftOf(second)).toEqual([]);
    expect(await storedIds(made)).toEqual([first]);
    expect(await leftOf(first)).not.toEqual([]);
  });

  it('refuses a live conversation: conflict, still live, still stored', async () => {
    const made = await backend();
    const { id } = await made.client.call('startConversation', { body: {} });

    await expect(made.client.send('deleteStoredConversation', { id })).rejects.toMatchObject({
      name: 'RefusedError',
      status: 409,
      code: 'conversation_live',
      message: expect.stringContaining('close it first') as string,
    });

    expect(
      (await made.client.call('listConversations', {})).conversations.map((c) => c.id),
    ).toEqual([id]);
    expect(await storedIds(made)).toEqual([id]);
    expect(await leftOf(id)).not.toEqual([]);
    await made.conversations.closeAll();
  });

  it('answers an unknown id, a malformed id and a second delete as not_found', async () => {
    const made = await backend();
    const id = await closedConversation({ made });

    await made.client.send('deleteStoredConversation', { id });

    for (const target of [id, UNKNOWN, 'not-an-id']) {
      const response = await made.call(`/stored-conversations/${target}`, { method: 'DELETE' });

      expect(response.status, target).toBe(404);
      expect(await response.json()).toMatchObject({ error: { code: 'not_found' } });
    }
  });
});
