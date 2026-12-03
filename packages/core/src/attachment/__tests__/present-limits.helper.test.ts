import { describe, expect, it } from 'vitest';
import { MemoryAttachments } from '../../testing/attachments.fake.js';
import { PNG_1X1_BASE64 } from '../../testing/images.constants.js';
import { AttachmentTypes } from '../attachment-types.service.js';
import {
  IMAGE_MEDIA_TYPES,
  MAX_ATTACHMENT_TEXT_CHARS,
  MAX_INLINE_TEXT_CHARS,
} from '../attachment.constants.js';
import type { AttachmentType } from '../attachment.types.js';
import { imageAttachmentType } from '../image-attachment.utils.js';
import { ingestAttachment } from '../ingest.helper.js';
import { presentMessages } from '../present.helper.js';

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A type of this name whose text form is `toText`, and one 1-byte file of it in a store. */
async function fileOf(toText: AttachmentType['toText'], name = 'x') {
  const type: AttachmentType = {
    name: `limits.${name}`,
    mediaTypes: [`application/x-${name}`],
    inspect: () => ({}),
    ...(toText && { toText }),
  };
  const store = new MemoryAttachments();
  const file = await store.put({ bytes: Buffer.from('x'), mediaType: `application/x-${name}` });

  return { type, store, file };
}

/** `fileOf`'s file, presented as a user message with `options` (timeouts, a run signal). */
async function present(
  of: Awaited<ReturnType<typeof fileOf>>,
  options: Partial<Parameters<typeof presentMessages>[0]> = {},
) {
  const [message] = await presentMessages({
    types: new AttachmentTypes([of.type]),
    store: of.store,
    native: [],
    messages: [{ role: 'user', content: '', attachments: [of.file] }],
    ...options,
  });

  return (message as { content: string }).content;
}

const named = (of: Awaited<ReturnType<typeof fileOf>>) =>
  `[attachment: unnamed, ${of.file.mediaType}, 1 B] attachment=${of.file.attachment}`;

describe('presentMessages: a text form that is wrong', () => {
  it('names a file whose text form returns something that is not text', async () => {
    const of = await fileOf(() => Promise.resolve(undefined as unknown as string), 'wrong');

    expect(await present(of)).toBe(named(of));
  });

  it('names a file whose text form throws before it returns a promise', async () => {
    const of = await fileOf(() => {
      throw new TypeError('thrown before a promise');
    }, 'sync');

    expect(await present(of)).toBe(named(of));
  });

  it('is left behind when it ignores its signal and takes longer than it may', async () => {
    const of = await fileOf(() => new Promise<string>(() => undefined), 'hang');

    expect(await present(of, { textTimeoutMs: 20 })).toBe(named(of));
  });

  it('cleans only what the text form returned up to its cap, and says how long it really was', async () => {
    const real = MAX_ATTACHMENT_TEXT_CHARS + 5_000;
    const of = await fileOf(async () => 'q'.repeat(real), 'long');

    expect(await present(of)).toContain(
      `Showing the first ${MAX_INLINE_TEXT_CHARS} of ${real} characters`,
    );
  });
});

describe('presentMessages: the time and the abort of a call', () => {
  it('never starts a text form when the call’s time ran out while the bytes were read', async () => {
    const started: string[] = [];
    const of = await fileOf(async () => (started.push('started'), 'text'), 'late');
    const read = of.store.read.bind(of.store);

    of.store.read = async (ref) => {
      await delay(40);

      return read(ref);
    };

    expect(await present(of, { presentTimeoutMs: 10 })).toBe(named(of));
    expect(started).toEqual([]);
  });

  it('names a file by its reference once the call’s time ran out, and never reads it', async () => {
    const store = new MemoryAttachments();
    const types = new AttachmentTypes([imageAttachmentType()]);
    const image = await ingestAttachment({
      types,
      store,
      input: { mediaType: 'image/png', data: PNG_1X1_BASE64 },
    });
    const info = store.info.bind(store);
    const read = store.read.bind(store);
    const reads: string[] = [];

    store.read = async (ref) => (reads.push(ref), read(ref));

    store.info = async (ref) => {
      await delay(40);

      return info(ref);
    };

    const [message] = await presentMessages({
      types,
      store,
      native: IMAGE_MEDIA_TYPES,
      messages: [{ role: 'user', content: '', attachments: [image] }],
      presentTimeoutMs: 10,
    });

    expect(reads).toEqual([]);
    expect(message).toMatchObject({
      content: `[attachment unavailable] attachment=${image.attachment}`,
    });
    expect(message).not.toHaveProperty('attachments');
  });

  it('asks the store for nothing at all once the time has run out', async () => {
    const store = new MemoryAttachments();
    const types = new AttachmentTypes([imageAttachmentType()]);
    const input = { mediaType: 'image/png', data: PNG_1X1_BASE64 };
    const first = await ingestAttachment({ types, store, input });
    const second = await ingestAttachment({ types, store, input });
    const info = store.info.bind(store);
    const asked: string[] = [];

    store.info = async (ref) => {
      asked.push(ref);
      await delay(40);

      return info(ref);
    };

    const [message] = await presentMessages({
      types,
      store,
      native: IMAGE_MEDIA_TYPES,
      messages: [{ role: 'user', content: '', attachments: [first, second] }],
      presentTimeoutMs: 10,
    });

    // The first lookup used the time up; the second was never made.
    expect(asked).toEqual([first.attachment]);
    expect(message).toMatchObject({
      content: [
        `[attachment unavailable] attachment=${first.attachment}`,
        `[attachment unavailable] attachment=${second.attachment}`,
      ].join('\n'),
    });
  });

  it('caps the text before it cleans it: what lies past the cap is never read', async () => {
    // Zero-width characters fill the whole cap; the visible text lies beyond it. Cleaned first,
    // that text would show; capped first, the cap is spent on characters that are then removed.
    const of = await fileOf(
      async () => '\u200B'.repeat(MAX_ATTACHMENT_TEXT_CHARS) + 'visible after the cap',
      'zerowidth',
    );

    expect(await present(of)).not.toContain('visible after the cap');
  });

  it('ends with the run’s abort even when it lands during the last attachment', async () => {
    const controller = new AbortController();
    const of = await fileOf(
      async () => (controller.abort(new Error('the run was stopped')), 'text'),
    );

    await expect(present(of, { signal: controller.signal })).rejects.toThrow('the run was stopped');
  });
});
