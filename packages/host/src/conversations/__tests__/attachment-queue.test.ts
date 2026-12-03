import { describe, expect, it } from 'vitest';
import { MemoryAttachments } from '@sheavly/core/attachment/memory-attachments.service';
import type { StoredAttachment } from '@sheavly/protocol/attachment/attachment.types';
import { attachmentRefSchema } from '@sheavly/protocol/attachment/attachment.validator';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import { until } from '@sheavly/testing/wait/until.fake';
import { PIXEL_PNG_BASE64 } from '../../testing/attachment-conversations.constants.js';
import {
  attachmentConversations,
  firstRef,
  pngInput,
} from '../../testing/attachment-conversations.fake.js';
import { follow, idle } from '../../testing/held-conversations.fake.js';
import type { Conversations } from '../conversations.service.js';

/** The first attachment of the first queued line of a `submit` answer. */
function firstQueued(answer: { queuedAttachments?: StoredAttachment[][] | undefined }) {
  const [file] = answer.queuedAttachments?.[0] ?? [];

  if (!file) throw new Error('The answer holds no queued attachment');

  return file;
}

/** A conversation whose first prompt is held at its model call, so later lines wait in the queue. */
async function running(params: Parameters<typeof attachmentConversations>[0] = {}) {
  const made = attachmentConversations({ ...params, held: [1] });
  const id = await made.conversations.start();

  await made.conversations.submit({ id, prompt: { text: 'first' } });
  await until(() => made.prompts.length === 1);

  return { ...made, id };
}

/** The attachments of the user messages of a history, by message. */
const attachmentsByMessage = (conversations: Conversations, id: ConversationId) =>
  conversations
    .messages(id)
    .flatMap((message) => (message.role === 'user' ? [message.attachments] : []));

const sizeOf = (made: { attachmentsOf: (id: ConversationId) => unknown }, id: ConversationId) =>
  (made.attachmentsOf(id) as { store: MemoryAttachments }).store.size;

describe('a queued prompt with attachments', () => {
  it('is stored when it is queued, holds only references, and sends those references when it starts', async () => {
    const made = await running();
    const { conversations, id } = made;
    const entries = follow({ conversations, id });
    const answer = await conversations.submit({
      id,
      prompt: { text: 'second', attachments: [pngInput()] },
    });

    expect(answer).toMatchObject({ status: 'queued', queued: ['second'] });

    const [kept] = answer.queuedAttachments?.[0] ?? [];

    // The bytes went to the store at once; the queue, its answer and the stream hold the record.
    expect(kept).toMatchObject({ mediaType: 'image/png', name: 'pixel.png', bytes: 70 });
    expect(sizeOf(made, id)).toBe(1);
    expect(await conversations.queuedPrompts(id)).toEqual({
      queued: ['second'],
      queuedAttachments: [[kept]],
    });
    expect(JSON.stringify(entries)).not.toContain(PIXEL_PNG_BASE64);

    made.release(1);
    await until(() => made.prompts.length === 2);
    await idle({ conversations, id });

    // No second ingest: the message has the very record the queue held, and nothing new was stored.
    expect(attachmentsByMessage(conversations, id)).toEqual([undefined, [kept]]);
    expect(sizeOf(made, id)).toBe(1);

    const started = entries.flatMap((entry) =>
      entry.kind === 'queue' && entry.update.type === 'prompt_started' ? [entry.update] : [],
    );

    expect(started).toMatchObject([{ text: 'second', attachments: [kept], queued: [] }]);
    expect(JSON.stringify(entries)).not.toContain(PIXEL_PNG_BASE64);
  });

  it('may be only an attachment: its line is empty, and it still starts', async () => {
    const made = await running();
    const { conversations, id } = made;
    const answer = await conversations.submit({
      id,
      prompt: { text: '', attachments: [pngInput('only.png')] },
    });

    expect(answer).toMatchObject({ status: 'queued', queued: [''] });
    made.release(1);
    await until(() => made.prompts.length === 2);
    await idle({ conversations, id });

    expect(attachmentsByMessage(conversations, id)[1]).toMatchObject([{ name: 'only.png' }]);
  });

  it('fails the sender when it is queued, not when it starts: a file past the quota queues nothing', async () => {
    const made = await running({ storeFor: () => new MemoryAttachments(0) });

    await expect(
      made.conversations.submit({
        id: made.id,
        prompt: { text: 'second', attachments: [pngInput()] },
      }),
    ).rejects.toMatchObject({ name: 'AttachmentError', reason: 'quota_exceeded' });
    await expect(
      made.conversations.submit({
        id: made.id,
        prompt: { text: 'third', attachments: [{ mediaType: 'application/pdf', data: 'AAAA' }] },
      }),
    ).rejects.toMatchObject({ reason: 'unsupported_type' });
    expect(await made.conversations.queue(made.id)).toEqual([]);
  });

  it('is refused before its files are stored when the queue could not hold them', async () => {
    const made = await running();
    const { conversations, id } = made;
    const first = await conversations.submit({
      id,
      prompt: { text: 'a', attachments: [pngInput()] },
    });
    const ref = firstQueued(first);
    const twenty = Array.from({ length: 20 }, () => ({ attachment: ref.attachment }));

    // 20 references to one file, five times: the queue holds a hundred attachments, and no more.
    await conversations.submit({
      id,
      prompt: { text: 'b', attachments: twenty.slice(0, 19) },
    });

    for (const text of ['c', 'd', 'e', 'f']) {
      await conversations.submit({ id, prompt: { text, attachments: twenty } });
    }

    await expect(
      conversations.submit({ id, prompt: { text: 'g', attachments: [pngInput('late.png')] } }),
    ).rejects.toMatchObject({ reason: 'cannot_queue' });
    // The refused line's file was never stored.
    expect(sizeOf(made, id)).toBe(1);
  });
});

describe('editing a queue that holds attachments', () => {
  it('removes a line and leaves its files in the store, which has no delete', async () => {
    const made = await running();
    const { conversations, id } = made;

    await conversations.submit({ id, prompt: { text: 'second', attachments: [pngInput()] } });
    await conversations.setQueue({ id, queued: [] });

    expect(await conversations.queuedPrompts(id)).toEqual({ queued: [] });
    expect(sizeOf(made, id)).toBe(1);
    made.release(1);
    await idle({ conversations, id });
    expect(made.prompts).toHaveLength(1);
  });

  it('keeps a line’s files by naming them again, and reads their record from the store, never from the client', async () => {
    const made = await running();
    const { conversations, id } = made;
    const answer = await conversations.submit({
      id,
      prompt: { text: 'second', attachments: [pngInput()] },
    });
    const kept = firstQueued(answer);
    const forged = { ...kept, bytes: 5, mediaType: 'image/gif' };

    await conversations.setQueue({
      id,
      queued: ['third', 'second'],
      queuedAttachments: [[], [forged]],
    });

    expect(await conversations.queuedPrompts(id)).toEqual({
      queued: ['third', 'second'],
      queuedAttachments: [[], [kept]],
    });
  });

  it('refuses a reference of another conversation or a forged one, changing nothing', async () => {
    const made = await running();
    const { conversations, id } = made;
    const other = await conversations.start();

    await conversations.submit({
      id: other,
      prompt: { text: 'theirs', attachments: [pngInput()] },
    });
    await idle({ conversations, id: other });

    const theirs = firstRef(conversations.messages(other)[0]);
    const forged = { ...theirs, attachment: attachmentRefSchema.parse(crypto.randomUUID()) };

    await conversations.submit({ id, prompt: { text: 'keep me' } });

    for (const attachment of [theirs, forged]) {
      await expect(
        conversations.setQueue({
          id,
          queued: ['keep me', 'stolen'],
          queuedAttachments: [[], [attachment]],
        }),
      ).rejects.toMatchObject({ name: 'AttachmentError', reason: 'not_found' });
    }

    expect(await conversations.queue(id)).toEqual(['keep me']);
  });

  it('refuses an empty line with no attachment, and a list that does not match the lines', async () => {
    const made = await running();

    await expect(made.conversations.setQueue({ id: made.id, queued: [''] })).rejects.toMatchObject({
      reason: 'bad_request',
    });
    await expect(
      made.conversations.setQueue({ id: made.id, queued: ['a'], queuedAttachments: [] }),
    ).rejects.toMatchObject({ reason: 'bad_request' });
  });
});

describe('a kept queue that holds attachments', () => {
  it('stores references only, restores them after a reopen, parked, and starts them with the next line', async () => {
    const store = new MemoryConversationStore();
    const first = await running({ store });
    const { id } = first;
    const answer = await first.conversations.submit({
      id,
      prompt: { text: 'later', attachments: [pngInput()] },
    });
    const [kept] = answer.queuedAttachments?.[0] ?? [];

    expect(await store.queue(id).load()).toEqual({
      queued: ['later'],
      queuedAttachments: [[kept]],
    });
    await first.conversations.close(id);

    const second = attachmentConversations({ store });

    await second.conversations.reopen(id);

    expect(await second.conversations.queuedPrompts(id)).toEqual({
      queued: ['later'],
      queuedAttachments: [[kept]],
    });
    expect(second.prompts).toEqual([]);

    await second.conversations.submit({ id, prompt: { text: 'new' } });
    await until(() => second.prompts.length === 2);
    await idle({ conversations: second.conversations, id });

    expect(attachmentsByMessage(second.conversations, id)).toEqual([undefined, [kept], undefined]);
    // The reference still resolves from the conversation's store after the restart.
    expect(await store.attachments(id).info(kept?.attachment as never)).toEqual(kept);
  });

  it('reads a queue stored before attachments existed as lines with none', async () => {
    const store = new MemoryConversationStore();
    const first = await running({ store });

    await first.conversations.submit({ id: first.id, prompt: { text: 'old' } });
    await first.conversations.close(first.id);

    const second = attachmentConversations({ store });

    await second.conversations.reopen(first.id);

    expect(await second.conversations.queuedPrompts(first.id)).toEqual({ queued: ['old'] });
  });
});
