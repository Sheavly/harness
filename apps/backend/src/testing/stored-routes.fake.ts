import path from 'node:path';
import { modelIdSchema } from '@sheavly/protocol/model/model.validator';
import { profileIdSchema } from '@sheavly/protocol/profile/profile.validator';
import { fakeFetch } from '@sheavly/testing/fetch/fake-fetch.fake';
import { seedFakeModel } from './seed-model.fake.js';
import { testBackend } from './backend.fake.js';

/** Test-only: a second profile, with a model and a key, beside the default one. */
export const OTHER_PROFILE = profileIdSchema.parse('9d2c7e10-6a4b-4f38-b1e5-5c0a8d3f2b71');
const OTHER_MODEL = modelIdSchema.parse('9d2c7e10-6a4b-4f38-b1e5-5c0a8d3f2b72');

type StoredBackend = Awaited<ReturnType<typeof storedBackend>>;

/**
 * Test-only: the real backend on a real file store under `<folders.base>/sheavly`, with the default
 * profile ready and a second one (`OTHER_PROFILE`). `folders.app` is the workspace.
 */
export async function storedBackend(folders: { base: string; app: string }) {
  const made = testBackend({
    home: path.join(folders.base, 'sheavly'),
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

/** Test-only: a conversation that ran one prompt and was closed, kept under `profile` (the default if none). */
export async function closedStoredConversation(params: {
  made: StoredBackend;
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

/** Test-only: the stored conversations the API lists, as the client reads them. */
export async function storedListing(made: StoredBackend) {
  return (await made.client.call('queryStoredConversations', { body: {} })).conversations;
}
