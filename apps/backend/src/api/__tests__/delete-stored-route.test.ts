import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { modelIdSchema } from '@sheavly/protocol/model/model.validator';
import { profileIdSchema } from '@sheavly/protocol/profile/profile.validator';
import { fakeFetch } from '@sheavly/testing/fetch/fake-fetch.fake';
import { useTempFolders } from '@sheavly/testing/files/temp-folders.fake';
import { seedFakeModel } from '../../testing/seed-model.fake.js';
import { testBackend } from '../../testing/backend.fake.js';

const OTHER_PROFILE = profileIdSchema.parse('9d2c7e10-6a4b-4f38-b1e5-5c0a8d3f2b71');
const OTHER_MODEL = modelIdSchema.parse('9d2c7e10-6a4b-4f38-b1e5-5c0a8d3f2b72');
const UNKNOWN = '00000000-0000-4000-8000-0000000000ff';

const folders = useTempFolders({ prefix: 'delete-stored-', names: ['app'] });
const home = () => path.join(folders.base, 'sheavly');

/** The real backend on a real file store, with the default profile ready and a second one. */
async function backend() {
  const made = testBackend({
    home: home(),
    workspace: folders.app,
    fetch: fakeFetch([{ type: 'response.output_text.delta', delta: 'hi' }]).fetch,
  });

  await seedFakeModel(made);
  await made.setup.putProfile({ id: OTHER_PROFILE, name: 'Home' });
  await made.setup.putModel({
    profile: OTHER_PROFILE,
    id: OTHER_MODEL,
    model: { name: 'Home', adapter: 'openai', definition: { model: 'gpt-home' } },
  });
  await made.setup.putCredential({
    profile: OTHER_PROFILE,
    model: OTHER_MODEL,
    secrets: { apiKey: 'key-home' },
  });

  return made;
}

/** A conversation that ran one prompt and was closed, kept under `profile` (the default if none). */
async function closedConversation(params: {
  made: Awaited<ReturnType<typeof backend>>;
  profile?: typeof OTHER_PROFILE;
}) {
  const { made, profile } = params;
  const { id } = await made.client.call('startConversation', {
    body: profile ? { profile } : {},
  });

  await (
    await made.call(`/conversations/${id}/prompts`, { method: 'POST', body: { text: 'hi' } })
  ).text();
  await made.client.send('closeConversation', { id });

  return id;
}

/** Every file and folder under the backend's home whose path names conversation `id`. */
async function leftOf(id: string): Promise<string[]> {
  return (await readdir(home(), { recursive: true })).filter((each) => each.includes(id));
}

const storedIds = async (made: Awaited<ReturnType<typeof backend>>) =>
  (await made.client.call('queryStoredConversations', { body: {} })).conversations.map(
    (stored) => stored.id,
  );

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
