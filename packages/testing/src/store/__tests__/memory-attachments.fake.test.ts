import { describe, expect, it } from 'vitest';
import { MemoryAttachments } from '@sheavly/core/attachment/memory-attachments.service';
import { describeAttachmentStore } from '../attachment-contract.fake.js';
import { MemoryConversationStore } from '../memory-store.fake.js';
import { CONVERSATION } from '../store-contract.fake.js';

describeAttachmentStore({
  name: 'MemoryAttachments',
  make: (limits) => new MemoryAttachments(limits?.maxFiles, limits?.maxBytes),
  retire: (store) => {
    store.retire();
  },
});

describe('MemoryConversationStore attachments', () => {
  it('hands out a retired store after the conversation is deleted, as the file store does', async () => {
    const store = new MemoryConversationStore();

    await store.delete(CONVERSATION);

    await expect(
      store.attachments(CONVERSATION).put({ bytes: Uint8Array.of(1), mediaType: 'text/plain' }),
    ).rejects.toMatchObject({ reason: 'unavailable' });
  });

  it('refuses a put as unavailable while failWith is set, like its other writes, and works once mended', async () => {
    const store = new MemoryConversationStore();
    const full = new Error('disk full');
    const file = { bytes: Uint8Array.of(1), mediaType: 'text/plain' };

    store.failWith(full);

    await expect(store.attachments(CONVERSATION).put(file)).rejects.toMatchObject({
      reason: 'unavailable',
      cause: full,
    });

    store.failWith(undefined);
    await expect(store.attachments(CONVERSATION).put(file)).resolves.toMatchObject({ bytes: 1 });
  });

  it('keeps one store per conversation for its life, and retires it with the conversation', async () => {
    const store = new MemoryConversationStore();
    const stored = await store.attachments(CONVERSATION).put({
      bytes: Uint8Array.of(1),
      mediaType: 'text/plain',
    });

    expect(store.attachments(CONVERSATION)).toBe(store.attachments(CONVERSATION));
    expect((await store.attachments(CONVERSATION).info(stored.attachment)).bytes).toBe(1);

    await store.delete(CONVERSATION);

    await expect(store.attachments(CONVERSATION).info(stored.attachment)).rejects.toMatchObject({
      reason: 'not_found',
    });
  });
});
