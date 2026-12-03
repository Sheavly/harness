import { describe, expect, it, vi } from 'vitest';
import { MemoryAttachments } from '@sheavly/core/attachment/memory-attachments.service';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import { until } from '@sheavly/testing/wait/until.fake';
import { PIXEL_PNG_BASE64 } from '../../testing/attachment-conversations.constants.js';
import { attachmentConversations } from '../../testing/attachment-conversations.fake.js';
import { readStoredAttachment } from '../upload.helper.js';

const PNG = Uint8Array.from(Buffer.from(PIXEL_PNG_BASE64, 'base64'));
const png = { mediaType: 'image/png', name: 'pixel.png' };
const never = new AbortController().signal;

describe('uploading a file to a live conversation', () => {
  it('stores it like a prompt’s file: type checked, facts read from the bytes, owned by the conversation', async () => {
    const made = attachmentConversations();
    const id = await made.conversations.start();
    const stored = await made.conversations.uploadAttachment({
      id,
      file: png,
      read: async () => PNG,
      signal: never,
    });

    expect(stored).toMatchObject({
      mediaType: 'image/png',
      name: 'pixel.png',
      facts: { width: 1 },
    });
    expect(await made.attachmentsOf(id)?.store.info(stored.attachment)).toEqual(stored);
  });

  it('refuses a media type no type takes before it asks for the body', async () => {
    const made = attachmentConversations();
    const id = await made.conversations.start();
    const read = vi.fn(async () => PNG);

    await expect(
      made.conversations.uploadAttachment({
        id,
        file: { mediaType: 'text/plain', name: undefined },
        read,
        signal: never,
      }),
    ).rejects.toMatchObject({ name: 'AttachmentError', reason: 'unsupported_type' });
    expect(read).not.toHaveBeenCalled();
  });

  it('asks for a body only on its turn: a second upload of the conversation waits for the first', async () => {
    const made = attachmentConversations();
    const id = await made.conversations.start();
    const first = Promise.withResolvers<Uint8Array>();
    const second = vi.fn(async () => PNG);
    const firstDone = made.conversations.uploadAttachment({
      id,
      file: png,
      read: () => first.promise,
      signal: never,
    });
    const secondDone = made.conversations.uploadAttachment({
      id,
      file: png,
      read: second,
      signal: never,
    });

    await until(() => made.attachmentsOf(id) !== undefined);
    expect(second).not.toHaveBeenCalled();

    first.resolve(PNG);
    await Promise.all([firstDone, secondDone]);

    expect(second).toHaveBeenCalledOnce();
  });

  it('keeps nothing and says it was stopped when the request goes away while the body is read', async () => {
    const kept: MemoryAttachments[] = [];
    const made = attachmentConversations({
      storeFor: ({ kept: store }) => {
        if (store instanceof MemoryAttachments) kept.push(store);

        return store;
      },
    });
    const id = await made.conversations.start();
    const gone = new AbortController();
    const waiting = made.conversations.uploadAttachment({
      id,
      file: png,
      read: async () => {
        gone.abort();

        throw new Error('the socket closed');
      },
      signal: gone.signal,
    });

    await expect(waiting).rejects.toMatchObject({ reason: 'bad_request' });
    expect(kept[0]?.size).toBe(0);
  });

  it('is not_found for a conversation that is not live, and the quota is the store’s', async () => {
    const made = attachmentConversations({ storeFor: () => new MemoryAttachments(0) });
    const id = await made.conversations.start();

    await expect(
      made.conversations.uploadAttachment({
        id,
        file: png,
        read: async () => PNG,
        signal: never,
      }),
    ).rejects.toMatchObject({ reason: 'quota_exceeded' });
    await expect(
      made.conversations.uploadAttachment({
        id: conversationIdSchema.parse('00000000-0000-4000-8000-000000000000'),
        file: png,
        read: async () => PNG,
        signal: never,
      }),
    ).rejects.toMatchObject({ reason: 'not_found' });
  });
});

describe('reading a file of a live conversation', () => {
  it('answers a malformed reference, an unknown one and another conversation’s with one message', async () => {
    const made = attachmentConversations();
    const mine = await made.conversations.start();
    const theirs = await made.conversations.start();
    const stored = await made.conversations.uploadAttachment({
      id: mine,
      file: png,
      read: async () => PNG,
      signal: never,
    });
    const refusals = await Promise.all(
      [stored.attachment, 'not-a-reference', crypto.randomUUID()].map((ref) =>
        readStoredAttachment({ live: made.conversations.get(theirs), ref }).catch(
          (caughtError: unknown) => caughtError,
        ),
      ),
    );
    const messages = refusals.map((refusal) => (refusal as Error).message);

    expect(
      refusals.every((refusal) => (refusal as { reason: string }).reason === 'not_found'),
    ).toBe(true);
    expect(new Set(messages).size).toBe(1);
    expect(
      (await readStoredAttachment({ live: made.conversations.get(mine), ref: stored.attachment }))
        .bytes,
    ).toEqual(PNG);
  });
});
