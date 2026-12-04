import path from 'node:path';
import type { StoredAttachment } from '@sheavly/protocol/attachment/attachment.types';
import { fakeFetchSequence } from '@sheavly/testing/fetch/fake-fetch.fake';
import { until } from '@sheavly/testing/wait/until.fake';
import { testBackend } from './backend.fake.js';
import { seedFakeModel } from './seed-model.fake.js';

const say = (text: string) => [{ type: 'response.output_text.delta', delta: text }];

/**
 * Test-only: the real backend (the real harness and every first-party extension), its HTTP app and
 * a fake model behind `fetch` that answers `ok`, with one conversation started. `requests` are
 * what the model was sent.
 */
export async function servedBackend(folders: { base: string; app: string }) {
  const model = fakeFetchSequence({ responses: [say('ok')] });
  const made = testBackend({
    home: path.join(folders.base, 'sheavly'),
    workspace: folders.app,
    fetch: model.fetch,
  });

  await seedFakeModel(made);

  const { id } = await made.client.call('startConversation', { body: {} });

  return { ...made, id, requests: model.requests };
}

type ServedBackend = Awaited<ReturnType<typeof servedBackend>>;

/** Uploads a file to the served conversation, as a client does: the bytes, their media type and a name. */
export function uploadFile(params: {
  world: ServedBackend;
  bytes: Uint8Array;
  mediaType: string;
  name: string;
}) {
  const { world, bytes, mediaType, name } = params;

  return world.client.upload('uploadAttachment', {
    id: world.id,
    file: { bytes, mediaType, name },
  });
}

/** Whether the served conversation has finished its run. */
export function isIdle(world: ServedBackend): boolean {
  return world.conversations.get(world.id).conversation.state === 'idle';
}

/** Names the uploaded file in a prompt without waiting for the run. */
export function submitFile(params: {
  world: ServedBackend;
  attachment: StoredAttachment['attachment'];
}) {
  const { world, attachment } = params;

  return world.conversations.submit({
    id: world.id,
    prompt: { text: 'look at this', attachments: [{ attachment }] },
  });
}

/** Names the uploaded file in a prompt, waits for the run, and returns what the model was sent. */
export async function modelSees(params: {
  world: ServedBackend;
  attachment: StoredAttachment['attachment'];
  timeoutMs?: number;
}): Promise<string> {
  const { world, attachment, timeoutMs } = params;

  await submitFile({ world, attachment });
  await until(() => isIdle(world), timeoutMs);

  return JSON.stringify(world.requests.map((request) => request.body));
}
