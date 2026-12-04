import { describe, expect, it } from 'vitest';
import {
  MAX_ATTACHMENT_BYTES,
  MAX_FACT_KEY_CHARS,
  MAX_INLINE_ATTACHMENT_BASE64_CHARS,
} from '@sheavly/protocol/attachment/attachment.constants';
import type { StoredAttachment } from '@sheavly/protocol/attachment/attachment.types';
import { attachmentRefSchema } from '@sheavly/protocol/attachment/attachment.validator';
import { PNG_1X1_BASE64 } from '../../testing/images.constants.js';
import { jpegHeader } from '../../testing/images.fake.js';
import { textAttachmentType } from '../../testing/text-attachment-type.fake.js';
import { MemoryAttachments } from '../memory-attachments.service.js';
import { AttachmentTypes } from '../attachment-types.service.js';
import { imageAttachmentType } from '../image-attachment.utils.js';
import { ingestAttachment, ingestAttachments } from '../ingest.helper.js';

const types = new AttachmentTypes([imageAttachmentType(), textAttachmentType()]);
const png = { mediaType: 'image/png', data: PNG_1X1_BASE64 };
const csv = (text: string) => ({
  mediaType: 'text/csv',
  name: 'sales.csv',
  data: Buffer.from(text).toString('base64'),
});

/** The error `ingestAttachment` rejects with; fails the test when it does not reject. */
async function failureOf(params: Parameters<typeof ingestAttachment>[0]): Promise<Error> {
  try {
    await ingestAttachment(params);
  } catch (caughtError) {
    if (caughtError instanceof Error) return caughtError;
  }

  throw new Error('expected ingestAttachment to reject');
}

describe('ingestAttachment', () => {
  it('has the type for the media type read the bytes, and keeps what it found', async () => {
    const store = new MemoryAttachments();
    const stored = await ingestAttachment({ types, store, input: png });

    expect(stored).toMatchObject({ mediaType: 'image/png', facts: { width: 1, height: 1 } });
    expect(stored.bytes).toBe(Buffer.from(PNG_1X1_BASE64, 'base64').length);
    expect((await store.read(stored.attachment)).bytes).toHaveLength(stored.bytes);
  });

  it('does the same for any other type a run has, and keeps the name', async () => {
    const store = new MemoryAttachments();
    const stored = await ingestAttachment({ types, store, input: csv('a,b\n1,2') });

    expect(stored).toMatchObject({ mediaType: 'text/csv', name: 'sales.csv', facts: { lines: 2 } });
  });

  it('refuses a media type no type takes, keeping nothing', async () => {
    const store = new MemoryAttachments();
    const input = { mediaType: 'application/pdf', data: 'JVBERi0=' };

    await expect(ingestAttachment({ types, store, input })).rejects.toMatchObject({
      reason: 'unsupported_type',
    });
    expect(store.size).toBe(0);
  });

  it('refuses bytes that are not what their type says, keeping nothing', async () => {
    const store = new MemoryAttachments();
    const wrong = {
      mediaType: 'image/png',
      data: jpegHeader({ width: 5, height: 5 }).toString('base64'),
    };

    await expect(ingestAttachment({ types, store, input: wrong })).rejects.toMatchObject({
      reason: 'invalid_attachment',
    });
    await expect(ingestAttachment({ types, store, input: csv('\u0000') })).rejects.toMatchObject({
      reason: 'invalid_attachment',
    });
    expect(store.size).toBe(0);
  });

  it('turns whatever an extension’s type throws into one refusal, without its message', async () => {
    const hostile = new AttachmentTypes([
      {
        name: 'hostile.type',
        mediaTypes: ['application/x-hostile'],
        inspect: () => {
          throw new RangeError('stack overflow while parsing /home/someone/secret');
        },
      },
    ]);
    const input = { mediaType: 'application/x-hostile', data: 'aGk=' };
    const failure = await failureOf({ types: hostile, store: new MemoryAttachments(), input });

    expect(failure).toMatchObject({ reason: 'invalid_attachment' });
    expect(failure.message).not.toContain('secret');
  });

  it('refuses facts that do not fit a message', async () => {
    const wide = new AttachmentTypes([
      {
        name: 'wide.type',
        mediaTypes: ['application/x-wide'],
        inspect: () => ({ ['k'.repeat(MAX_FACT_KEY_CHARS + 1)]: 1 }),
      },
    ]);
    const input = { mediaType: 'application/x-wide', data: 'aGk=' };

    await expect(
      ingestAttachment({ types: wide, store: new MemoryAttachments(), input }),
    ).rejects.toMatchObject({ reason: 'invalid_attachment' });
  });

  it('refuses empty data and data over the limit before any type reads it', async () => {
    const store = new MemoryAttachments();
    const reads: number[] = [];
    const counting = new AttachmentTypes([
      {
        name: 'count.type',
        mediaTypes: ['application/x-count'],
        inspect: (file) => (reads.push(file.bytes.length), {}),
      },
    ]);
    const empty = { mediaType: 'application/x-count', data: '=' };
    const huge = {
      mediaType: 'application/x-count',
      data: Buffer.alloc(MAX_ATTACHMENT_BYTES + 1).toString('base64'),
    };

    const tooLong = {
      mediaType: 'application/x-count',
      data: 'A'.repeat(MAX_INLINE_ATTACHMENT_BASE64_CHARS + 1),
    };

    for (const input of [empty, huge, tooLong]) {
      await expect(ingestAttachment({ types: counting, store, input })).rejects.toMatchObject({
        reason: 'invalid_attachment',
      });
    }

    expect(reads).toEqual([]);
  });

  it('refuses an input that is not well formed, without echoing it', async () => {
    const store = new MemoryAttachments();
    const bad = [
      { mediaType: 'Text/CSV', data: 'YSxi' },
      { mediaType: 'text/csv', name: '../secret', data: 'YSxi' },
      { mediaType: 'text/csv', data: 'not base64!' },
      { attachment: 'not-a-uuid' },
      {},
    ] as unknown as Parameters<typeof ingestAttachment>[0]['input'][];

    for (const input of bad) {
      const failure = await failureOf({ types, store, input });

      expect(failure).toMatchObject({ reason: 'invalid_attachment' });
      expect(failure.message).not.toContain('secret');
    }

    expect(store.size).toBe(0);
  });

  it('answers a reference with what the store knows, not what a caller said', async () => {
    const store = new MemoryAttachments();
    const stored = await ingestAttachment({ types, store, input: png });

    expect(
      await ingestAttachment({ types, store, input: { attachment: stored.attachment } }),
    ).toEqual(stored);
  });

  it('refuses a store that answers a put with a record of something else', async () => {
    const store = new MemoryAttachments();
    const put = store.put.bind(store);
    const answers = [
      (stored: StoredAttachment) => ({ ...stored, bytes: stored.bytes + 1 }),
      (stored: StoredAttachment) => ({ ...stored, mediaType: 'image/jpeg' }),
      (stored: StoredAttachment) => ({ ...stored, name: '../escape' }),
    ];

    for (const answer of answers) {
      store.put = async (params) => answer(await put(params));

      await expect(ingestAttachment({ types, store, input: png })).rejects.toMatchObject({
        reason: 'unavailable',
      });
    }
  });

  it('refuses a store that answers a reference with another record or a malformed one', async () => {
    const store = new MemoryAttachments();
    const first = await ingestAttachment({ types, store, input: png });
    const second = await ingestAttachment({ types, store, input: png });
    const answers = [second, { ...first, bytes: 0 }];

    for (const answer of answers) {
      store.info = async () => answer;

      await expect(
        ingestAttachment({ types, store, input: { attachment: first.attachment } }),
      ).rejects.toMatchObject({ reason: 'unavailable' });
    }
  });

  it('refuses an input that is not an object with an attachment error, not a type error', async () => {
    const store = new MemoryAttachments();

    for (const input of [null, 'text', 42, undefined]) {
      await expect(
        ingestAttachment({
          types,
          store,
          input: input as unknown as Parameters<typeof ingestAttachment>[0]['input'],
        }),
      ).rejects.toMatchObject({ reason: 'invalid_attachment' });
    }
  });

  it('refuses a reference that is not of this conversation', async () => {
    const input = { attachment: attachmentRefSchema.parse(crypto.randomUUID()) };

    await expect(
      ingestAttachment({ types, store: new MemoryAttachments(), input }),
    ).rejects.toMatchObject({ reason: 'not_found' });
  });
});

describe('ingestAttachment with a signal', () => {
  it('keeps nothing when the signal had already aborted', async () => {
    const store = new MemoryAttachments();

    await expect(
      ingestAttachment({ types, store, input: png, signal: AbortSignal.abort() }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(store.size).toBe(0);
  });

  it('rejects when the abort came during the put, and the file the put kept stays in the store', async () => {
    const base = new MemoryAttachments();
    const controller = new AbortController();
    const store = {
      put: async (put: Parameters<MemoryAttachments['put']>[0]) => {
        controller.abort();

        return base.put(put);
      },
      info: (ref: Parameters<MemoryAttachments['info']>[0]) => base.info(ref),
      read: (ref: Parameters<MemoryAttachments['read']>[0]) => base.read(ref),
    };

    await expect(
      ingestAttachment({ types, store, input: png, signal: controller.signal }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    // The documented limit: the store has no delete.
    expect(base.size).toBe(1);
  });

  it('stops ingesting the later files once aborted', async () => {
    const store = new MemoryAttachments();
    const controller = new AbortController();
    const abortAfterFirst = ingestAttachments({
      types,
      store,
      inputs: [png, png, png],
      signal: controller.signal,
    });

    controller.abort();

    await expect(abortAfterFirst).rejects.toMatchObject({ name: 'AbortError' });
    expect(store.size).toBeLessThanOrEqual(1);
  });
});

describe('ingestAttachments', () => {
  it('keeps them in order, and stops at the first one the quota refuses', async () => {
    const store = new MemoryAttachments(2);

    await expect(
      ingestAttachments({ types, store, inputs: [png, png, png] }),
    ).rejects.toMatchObject({
      reason: 'quota_exceeded',
    });
    expect(store.size).toBe(2);
  });
});
