import { describe, expect, it } from 'vitest';
import type { StoredAttachment } from '@sheavly/protocol/attachment/attachment.types';
import { attachmentRefSchema } from '@sheavly/protocol/attachment/attachment.validator';
import { AttachmentError } from '../../errors/attachment.errors.js';
import { AttachmentTypes } from '../attachment-types.service.js';
import { MAX_CALL_NATIVE_ATTACHMENTS, MAX_CALL_NATIVE_BYTES } from '../attachment.constants.js';
import type { AttachmentStore } from '../attachment.types.js';
import { imageAttachmentType } from '../image-attachment.utils.js';
import { presentMessages } from '../present.helper.js';

const LEFT_OUT = 'left out of this request to keep it small';
const types = new AttachmentTypes([imageAttachmentType()]);

/**
 * A store of images that only claims its sizes: `info` says `sizeOf(index)` bytes, and `read`
 * counts the reads and answers with that many zero bytes (what a record that says so holds).
 */
function claimingStore(sizeOf: (index: number) => number) {
  const records: StoredAttachment[] = [];
  const reads: string[] = [];
  const store: AttachmentStore = {
    put: () => Promise.reject(new Error('not used')),
    delete: () => Promise.reject(new Error('not used')),
    info: async (ref) => {
      const found = records.find((record) => record.attachment === ref);

      if (!found) throw new AttachmentError({ reason: 'not_found', message: 'unknown' });

      return found;
    },
    read: async (ref) => {
      reads.push(ref);

      const attachment = records.find((record) => record.attachment === ref);

      if (!attachment) throw new Error('unknown');

      return { attachment, bytes: new Uint8Array(attachment.bytes) };
    },
  };
  const add = () => {
    const record: StoredAttachment = {
      attachment: attachmentRefSchema.parse(crypto.randomUUID()),
      mediaType: 'image/png',
      bytes: sizeOf(records.length),
    };

    records.push(record);

    return record;
  };

  return { store, reads, add };
}

const present = (params: { store: AttachmentStore; files: StoredAttachment[][] }) =>
  presentMessages({
    types,
    store: params.store,
    native: ['image/png'],
    messages: params.files.map((attachments) => ({ role: 'user', content: '', attachments })),
  });

const nativeCount = (messages: Awaited<ReturnType<typeof present>>) =>
  messages.filter((message) => message.role !== 'assistant' && message.attachments).length;

describe('presentMessages: the native bytes of one call', () => {
  it('sends the newest images as they are and names the older ones that do not fit, unread', async () => {
    // Each file claims a little over half the budget: only one fits.
    const { store, reads, add } = claimingStore(() => Math.floor(MAX_CALL_NATIVE_BYTES / 2) + 1);
    const files = [add(), add(), add()];
    const messages = await present({ store, files: files.map((file) => [file]) });

    expect(nativeCount(messages)).toBe(1);
    expect(messages[2]).toHaveProperty('attachments');
    expect(reads).toEqual([files[2]?.attachment]);

    for (const index of [0, 1]) {
      expect(messages[index]).not.toHaveProperty('attachments');
      expect(messages[index]?.content).toContain(LEFT_OUT);
      expect(messages[index]?.content).toContain(`attachment=${files[index]?.attachment}`);
    }
  });

  it('counts the store’s recorded size, so many large images never all get read', async () => {
    const { store, reads, add } = claimingStore(() => 8 * 1024 * 1024);
    const files = Array.from({ length: 12 }, () => add());
    const messages = await present({ store, files: files.map((file) => [file]) });

    // 20 MiB holds two 8 MiB files; the other ten are named without a read.
    expect(nativeCount(messages)).toBe(2);
    expect(reads).toHaveLength(2);
    expect(messages.filter((message) => message.content.includes(LEFT_OUT))).toHaveLength(10);
  });

  it('names a single image larger than the whole budget without reading it', async () => {
    const { store, reads, add } = claimingStore(() => 32 * 1024 * 1024);
    const [message] = await present({ store, files: [[add()]] });

    expect(message).not.toHaveProperty('attachments');
    expect(message?.content).toContain(LEFT_OUT);
    expect(reads).toEqual([]);
  });

  it('allows at most the number of files it is set to, however small they are', async () => {
    const { store, reads, add } = claimingStore(() => 10);
    const total = MAX_CALL_NATIVE_ATTACHMENTS + 5;
    const files = Array.from({ length: total }, () => add());
    const messages = await present({ store, files: files.map((file) => [file]) });

    expect(nativeCount(messages)).toBe(MAX_CALL_NATIVE_ATTACHMENTS);
    expect(reads).toHaveLength(MAX_CALL_NATIVE_ATTACHMENTS);
    // The oldest are the ones left out.
    expect(messages.slice(0, 5).every((message) => message.content.includes(LEFT_OUT))).toBe(true);
    expect(messages[total - 1]).toHaveProperty('attachments');
  });

  it('shares the budget across the files of one message, newest message first', async () => {
    const { store, add } = claimingStore(() => Math.floor(MAX_CALL_NATIVE_BYTES / 2));
    const [a, b, c] = [add(), add(), add()];
    const [older, newer] = await present({ store, files: [[a], [b, c]] });

    // Two fit in all: the newer message's two, so the older one is named.
    expect(newer).toHaveProperty('attachments');
    expect((newer as { attachments: unknown[] }).attachments).toHaveLength(2);
    expect(older).not.toHaveProperty('attachments');
    expect(older?.content).toContain(LEFT_OUT);
  });

  it('does not count a file that was named for another reason, such as a missing record', async () => {
    const { store, add } = claimingStore(() => 10);
    const known = add();
    const missing = { ...add(), attachment: attachmentRefSchema.parse(crypto.randomUUID()) };
    const [message] = await present({ store, files: [[missing, known]] });

    expect(message).toMatchObject({ attachments: [{ mediaType: 'image/png' }] });
    expect(message?.content).toContain('[attachment unavailable]');
  });
});
