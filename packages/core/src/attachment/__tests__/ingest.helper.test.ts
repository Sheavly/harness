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
import { AttachmentError } from '../../errors/attachment.errors.js';
import type { AttachmentStore } from '../attachment.types.js';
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

/** `base` with some methods replaced: the way a test makes one store call fail or notice. */
function withDelete(base: MemoryAttachments, change: Partial<AttachmentStore>): AttachmentStore {
  return {
    put: (put) => base.put(put),
    info: (ref) => base.info(ref),
    read: (ref) => base.read(ref),
    delete: (ref) => base.delete(ref),
    ...change,
  };
}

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

  it('rejects when the abort came during the put, and takes the file the put kept back', async () => {
    const base = new MemoryAttachments();
    const controller = new AbortController();
    const store = withDelete(base, {
      put: async (put) => {
        controller.abort();

        return base.put(put);
      },
    });

    await expect(
      ingestAttachment({ types, store, input: png, signal: controller.signal }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(base.size).toBe(0);
  });

  it('keeps nothing when aborted between the files', async () => {
    const base = new MemoryAttachments();
    const controller = new AbortController();
    let puts = 0;
    const store = withDelete(base, {
      put: async (put) => {
        puts += 1;

        const stored = await base.put(put);

        if (puts === 2) controller.abort();

        return stored;
      },
    });

    await expect(
      ingestAttachments({ types, store, inputs: [png, png, png], signal: controller.signal }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(base.size).toBe(0);
  });
});

describe('ingestAttachments when a delete fails', () => {
  const failingDelete = (base: MemoryAttachments) =>
    withDelete(base, {
      delete: async () => {
        throw new Error('Cannot delete.');
      },
    });

  it('tells the leftovers of an abort to onLeftover and rethrows the abort unchanged', async () => {
    const base = new MemoryAttachments();
    const controller = new AbortController();
    const reason = new DOMException('stopped', 'AbortError');
    let puts = 0;
    const store = withDelete(base, {
      put: async (put) => {
        puts += 1;

        const stored = await base.put(put);

        if (puts === 2) controller.abort(reason);

        return stored;
      },
      delete: async () => {
        throw new Error('Cannot delete.');
      },
    });
    const told: unknown[] = [];

    await expect(
      ingestAttachments({
        types,
        store,
        inputs: [png, png],
        signal: controller.signal,
        onLeftover: (leftovers) => told.push(...leftovers),
      }),
    ).rejects.toBe(reason);
    expect(told).toHaveLength(2);
    expect(told).toMatchObject([
      { cause: { message: 'Cannot delete.' } },
      { cause: { message: 'Cannot delete.' } },
    ]);
    expect(base.size).toBe(2);
  });

  it('does not call onLeftover for an attachment error, which holds them on its cause', async () => {
    const base = new MemoryAttachments(1);
    const told: unknown[] = [];
    const failure = await ingestAttachments({
      types,
      store: failingDelete(base),
      inputs: [png, png],
      onLeftover: (leftovers) => told.push(...leftovers),
    }).catch((caughtError: unknown) => caughtError);

    expect(failure).toMatchObject({ reason: 'quota_exceeded' });
    expect(told).toEqual([]);
  });
});

describe('ingestAttachments', () => {
  it('keeps them in order, and leaves nothing when the quota refuses a later one', async () => {
    const store = new MemoryAttachments(2);

    await expect(
      ingestAttachments({ types, store, inputs: [png, png, png] }),
    ).rejects.toMatchObject({
      reason: 'quota_exceeded',
    });
    expect(store.size).toBe(0);
  });

  it('checks every input before the first put: an invalid last file leaves the store empty', async () => {
    const store = new MemoryAttachments();
    const puts: string[] = [];
    const watched = withDelete(store, {
      put: async (put) => {
        puts.push(put.mediaType);

        return store.put(put);
      },
    });

    await expect(
      ingestAttachments({
        types,
        store: watched,
        inputs: [png, png, { mediaType: 'image/png', data: 'AAAA' }],
      }),
    ).rejects.toMatchObject({ reason: 'invalid_attachment' });
    expect(puts).toEqual([]);
    expect(store.size).toBe(0);
  });

  it('deletes the files already stored when the third put throws', async () => {
    const base = new MemoryAttachments();
    let puts = 0;
    const store = withDelete(base, {
      put: async (put) => {
        puts += 1;

        if (puts === 3) {
          throw new AttachmentError({ reason: 'unavailable', message: 'The disk is full.' });
        }

        return base.put(put);
      },
    });

    await expect(
      ingestAttachments({ types, store, inputs: [png, png, png] }),
    ).rejects.toMatchObject({ reason: 'unavailable', message: 'The disk is full.' });
    expect(base.size).toBe(0);
  });

  it('never deletes a reference input, only what this call stored', async () => {
    const store = new MemoryAttachments(3);
    const before = await ingestAttachment({ types, store, input: png });

    await expect(
      ingestAttachments({
        types,
        store,
        inputs: [{ attachment: before.attachment }, png, png, png],
      }),
    ).rejects.toMatchObject({ reason: 'quota_exceeded' });
    expect(store.size).toBe(1);
    expect((await store.info(before.attachment)).attachment).toBe(before.attachment);
  });

  it('keeps the original failure, with the cleanup failure on its cause, when a delete fails', async () => {
    const base = new MemoryAttachments(1);
    const store = withDelete(base, {
      delete: async () => {
        throw new AttachmentError({ reason: 'unavailable', message: 'Cannot delete.' });
      },
    });

    const failure = await ingestAttachments({ types, store, inputs: [png, png] }).catch(
      (caughtError: unknown) => caughtError,
    );

    expect(failure).toBeInstanceOf(AttachmentError);
    expect(failure).toMatchObject({ reason: 'quota_exceeded' });
    expect((failure as AttachmentError).cause).toBeInstanceOf(AggregateError);
    expect((failure as AttachmentError).message).toContain('could not be removed');
  });
});
