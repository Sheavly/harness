import { describe, expect, it, vi } from 'vitest';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import { until } from '@sheavly/testing/wait/until.fake';
import { PIXEL_PNG_BASE64 } from '../../testing/attachment-conversations.constants.js';
import { attachmentConversations, pngInput } from '../../testing/attachment-conversations.fake.js';
import { failStorageOf } from '../../testing/storage-failure.fake.js';
import { MAX_CONCURRENT_BODY_READS } from '../conversations.constants.js';
import type { Conversations } from '../conversations.service.js';

const PNG = Uint8Array.from(Buffer.from(PIXEL_PNG_BASE64, 'base64'));
const png = { mediaType: 'image/png', name: 'pixel.png' };

/** An upload of conversation `id` whose body never arrives until `release` is called. */
function stalledUpload(params: {
  conversations: Conversations;
  id: ConversationId;
  signal?: AbortSignal;
}) {
  const body = Promise.withResolvers<Uint8Array>();
  const read = vi.fn(() => body.promise);
  const settled = params.conversations.uploadAttachment({
    id: params.id,
    file: png,
    read,
    signal: params.signal ?? new AbortController().signal,
  });

  return { read, settled, release: () => body.resolve(PNG) };
}

describe('an upload whose body stalls', () => {
  it('holds neither its conversation’s turn nor an ingest slot: prompts with files go on while more uploads than readers stall', async () => {
    const made = attachmentConversations();
    const ids = await Promise.all(
      Array.from({ length: MAX_CONCURRENT_BODY_READS + 2 }, () => made.conversations.start()),
    );
    const stalled = ids.map((id) => stalledUpload({ conversations: made.conversations, id }));

    await until(() => stalled.filter(({ read }) => read.mock.calls.length > 0).length === 8);

    // Every reader is taken by a body that has not come; two uploads wait for a reader.
    expect(stalled.filter(({ read }) => read.mock.calls.length > 0)).toHaveLength(
      MAX_CONCURRENT_BODY_READS,
    );

    // The conversation of a stalled upload takes a prompt with a file, and so do the others, all at
    // once: more than the ingest gate takes at a time, none held up by a network that is not there.
    const answers = await Promise.all(
      ids.slice(0, 7).map((id) =>
        made.conversations.submit({
          id,
          prompt: { text: 'with a file', attachments: [pngInput()] },
        }),
      ),
    );

    expect(answers.every(({ status }) => status === 'started')).toBe(true);

    for (const upload of stalled) upload.release();

    expect((await Promise.all(stalled.map(({ settled }) => settled))).length).toBe(ids.length);
  });

  it('reads the next body of a conversation only after the one before has been read', async () => {
    const made = attachmentConversations();
    const id = await made.conversations.start();
    const first = stalledUpload({ conversations: made.conversations, id });
    const second = stalledUpload({ conversations: made.conversations, id });

    await until(() => first.read.mock.calls.length === 1);
    expect(second.read).not.toHaveBeenCalled();

    first.release();
    await until(() => second.read.mock.calls.length === 1);
    second.release();
    await Promise.all([first.settled, second.settled]);
  });

  it('leaves the line and keeps nothing when its request goes away while it waits for a reader', async () => {
    const made = attachmentConversations();
    const id = await made.conversations.start();
    const first = stalledUpload({ conversations: made.conversations, id });
    const gone = new AbortController();
    const waiting = stalledUpload({ conversations: made.conversations, id, signal: gone.signal });

    await until(() => first.read.mock.calls.length === 1);
    gone.abort();

    await expect(waiting.settled).rejects.toMatchObject({ reason: 'bad_request' });
    expect(waiting.read).not.toHaveBeenCalled();

    first.release();
    await first.settled;
    expect(made.attachmentsOf(id)?.store).toBeDefined();
  });
});

describe('uploads waiting in the host', () => {
  it('refuses one past the conversation’s cap at once, as busy, before it reads anything', async () => {
    const made = attachmentConversations();
    const id = await made.conversations.start();
    const held = Array.from({ length: 8 }, () =>
      stalledUpload({ conversations: made.conversations, id }),
    );
    const refused = stalledUpload({ conversations: made.conversations, id });

    await expect(refused.settled).rejects.toMatchObject({
      name: 'ConversationsError',
      reason: 'busy',
    });
    expect(refused.read).not.toHaveBeenCalled();

    // The ones held still go through, in order, and the cap is free again afterwards.
    for (const upload of held) upload.release();

    await Promise.all(held.map(({ settled }) => settled));

    const again = stalledUpload({ conversations: made.conversations, id });

    again.release();
    await again.settled;
  });

  it('refuses one past the host’s cap, whichever conversation it is for', async () => {
    const made = attachmentConversations();
    const ids = await Promise.all(Array.from({ length: 9 }, () => made.conversations.start()));
    const held = ids.flatMap((id) =>
      Array.from({ length: 8 }, () => stalledUpload({ conversations: made.conversations, id })),
    );
    const refused = held.slice(64);

    for (const upload of refused) {
      await expect(upload.settled).rejects.toMatchObject({ reason: 'busy' });
    }

    for (const upload of held.slice(0, 64)) upload.release();

    await Promise.all(held.slice(0, 64).map(({ settled }) => settled));
  });
});

describe('an upload that cannot be taken, refused before its body is read', () => {
  it('is bad_request for a conversation that keeps no attachments', async () => {
    const made = attachmentConversations({ without: true });
    const id = await made.conversations.start();
    const read = vi.fn(async () => PNG);

    await expect(
      made.conversations.uploadAttachment({
        id,
        file: png,
        read,
        signal: new AbortController().signal,
      }),
    ).rejects.toMatchObject({ reason: 'bad_request' });
    expect(read).not.toHaveBeenCalled();
  });

  it('is refused as a prompt is for a conversation whose storage failed', async () => {
    const store = new MemoryConversationStore();
    const made = attachmentConversations({ store });
    const id = await made.conversations.start();
    const read = vi.fn(async () => PNG);

    await failStorageOf({ store, conversations: made.conversations, id });

    const prompt = made.conversations
      .submit({ id, prompt: { text: 'x' } })
      .catch((caughtError: unknown) => caughtError);
    const upload = made.conversations
      .uploadAttachment({ id, file: png, read, signal: new AbortController().signal })
      .catch((caughtError: unknown) => caughtError);

    expect(await upload).toMatchObject({ name: 'ConversationsError', reason: 'storage_failed' });
    expect(await prompt).toMatchObject({ reason: 'storage_failed' });
    expect(read).not.toHaveBeenCalled();
  });
});
