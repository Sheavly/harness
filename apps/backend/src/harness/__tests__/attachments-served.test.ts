import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { StoredAttachment } from '@sheavly/protocol/attachment/attachment.types';
import type { Model } from '@sheavly/protocol/model/model.types';
import { modelIdSchema } from '@sheavly/protocol/model/model.validator';
import { profileIdSchema } from '@sheavly/protocol/profile/profile.validator';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { fakeFetchSequence } from '@sheavly/testing/fetch/fake-fetch.fake';
import { useTempFolders } from '@sheavly/testing/files/temp-folders.fake';
import { until } from '@sheavly/testing/wait/until.fake';
import { testBackend } from '../../testing/backend.fake.js';

const PROFILE = profileIdSchema.parse('4b1f9a52-3c5e-4a77-9d64-0e2b7f1c8a30');
const MODEL = modelIdSchema.parse('4b1f9a52-3c5e-4a77-9d64-0e2b7f1c8a31');
const PIXEL =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const png = (name = 'pixel.png') => ({ mediaType: 'image/png', name, data: PIXEL });
const say = (text: string) => [{ type: 'response.output_text.delta', delta: text }];

const folders = useTempFolders({ prefix: 'served-attachments-', names: ['app'] });
const sheavly = () => path.join(folders.base, 'sheavly');

/** A backend on a model that answers `ok`; once `hold()` is called, its model calls wait for the release. */
function backend() {
  const { fetch } = fakeFetchSequence({ responses: [say('ok')] });
  let gate: Promise<void> | undefined;
  const gated: typeof fetch = async (input, init) => {
    await gate;

    return fetch(input, init);
  };
  const made = testBackend({ home: sheavly(), workspace: folders.app, fetch: gated });

  return {
    ...made,
    hold: () => {
      let open: () => void = () => undefined;

      gate = new Promise<void>((resolve) => (open = resolve));

      return open;
    },
  };
}

type HeldBackend = ReturnType<typeof backend>;

/** One profile with a model and a key, set up as a UI does. */
async function withProfile(made: HeldBackend) {
  const model: Model = {
    id: MODEL,
    name: 'Astra',
    adapter: 'openai',
    definition: { model: 'gpt-astra' },
  };

  await made.setup.putProfile({ id: PROFILE, name: 'Work' });
  await made.setup.putModel({ profile: PROFILE, id: MODEL, model });
  await made.setup.putCredential({ profile: PROFILE, model: MODEL, secrets: { apiKey: 'key' } });
  await made.setup.setDefaultProfile(PROFILE);
}

const settled = (made: HeldBackend, id: ConversationId) =>
  until(() => made.conversations.get(id).conversation.state === 'idle');

/** Every path under the user's folder, relative to it. */
const everyPath = async () => (await readdir(sheavly(), { recursive: true })).map(String);

/** The attachments of the first user message of conversation `id`. */
function firstAttachments(made: HeldBackend, id: ConversationId): StoredAttachment[] {
  const [first] = made.conversations.messages(id);

  return first?.role === 'user' ? (first.attachments ?? []) : [];
}

/** Starts a conversation, sends it a prompt with one file, waits for its run, returns its id and file. */
async function promptedWithFile(made: HeldBackend) {
  const id = await made.conversations.start();

  await made.conversations.submit({ id, prompt: { text: 'look', attachments: [png()] } });
  await settled(made, id);

  const [ref] = firstAttachments(made, id) as [StoredAttachment];

  return { id, ref };
}

describe('a served conversation’s attachments, kept in files', () => {
  it('keeps a prompt’s file with its conversation, and resolves it again after a restart', async () => {
    const made = backend();

    await withProfile(made);

    const { id, ref } = await promptedWithFile(made);

    expect(ref).toMatchObject({ mediaType: 'image/png', name: 'pixel.png', bytes: 70 });
    expect((await everyPath()).some((each) => each.includes(ref.attachment))).toBe(true);
    await made.conversations.closeAll();

    // A restart: new objects over the same folders.
    const restarted = backend();

    await restarted.conversations.reopen(id);

    const live = restarted.conversations.get(id);

    expect(firstAttachments(restarted, id)).toEqual([ref]);
    expect(await live.attachments?.store.info(ref.attachment)).toEqual(ref);
    expect((await live.attachments?.store.read(ref.attachment))?.bytes.byteLength).toBe(70);
    expect(live.attachments?.types.find('image/png')?.name).toBe('core.image');
    await restarted.conversations.closeAll();
  });

  it('never resolves one conversation’s reference in another conversation of the same backend', async () => {
    const made = backend();

    await withProfile(made);

    const { ref } = await promptedWithFile(made);
    const other = await made.conversations.start();

    await expect(
      made.conversations.submit({
        id: other,
        prompt: { text: 'theirs', attachments: [{ attachment: ref.attachment }] },
      }),
    ).rejects.toMatchObject({ name: 'AttachmentError', reason: 'not_found' });
    expect(made.conversations.messages(other)).toEqual([]);
    await made.conversations.closeAll();
  });

  it('deletes a conversation’s files with the conversation, through the real flow', async () => {
    const made = backend();

    await withProfile(made);

    const { id, ref } = await promptedWithFile(made);

    await made.conversations.close(id);
    expect((await everyPath()).some((each) => each.includes(ref.attachment))).toBe(true);

    await made.conversations.deleteStored(id);

    expect((await everyPath()).filter((each) => each.includes(ref.attachment))).toEqual([]);
    expect((await everyPath()).filter((each) => each.includes(id))).toEqual([]);
    await expect(made.conversations.reopen(id)).rejects.toMatchObject({ reason: 'not_found' });
  });

  it('keeps a queued prompt’s file at once, writes only its reference to the queue, and restores it after a restart', async () => {
    const made = backend();

    await withProfile(made);

    const id = await made.conversations.start();
    const release = made.hold();

    await made.conversations.submit({ id, prompt: { text: 'first' } });

    const answer = await made.conversations.submit({
      id,
      prompt: { text: 'second', attachments: [png('later.png')] },
    });
    const [ref] = answer.queuedAttachments?.[0] ?? [];

    expect(answer).toMatchObject({ status: 'queued', queued: ['second'] });
    expect((await everyPath()).some((each) => each.includes(ref?.attachment ?? '?'))).toBe(true);
    await made.conversations.close(id);
    release();

    const queueFile = (await everyPath()).find((each) => each.endsWith('queue.json')) ?? '';
    const stored = await readFile(path.join(sheavly(), queueFile), 'utf8');

    expect(stored).toContain(ref?.attachment);
    expect(stored).not.toContain(PIXEL);

    const restarted = backend();

    await restarted.conversations.reopen(id);

    expect(await restarted.conversations.queuedPrompts(id)).toEqual({
      queued: ['second'],
      queuedAttachments: [[ref]],
    });
    expect(
      await restarted.conversations.get(id).attachments?.store.info(ref?.attachment as never),
    ).toEqual(ref);
    await restarted.conversations.closeAll();
  });
});
