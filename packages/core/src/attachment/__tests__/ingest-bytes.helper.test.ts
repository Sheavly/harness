import { describe, expect, it } from 'vitest';
import { MAX_ATTACHMENT_BYTES } from '@sheavly/protocol/attachment/attachment.constants';
import { PNG_1X1_BASE64 } from '../../testing/images.constants.js';
import { jpegHeader } from '../../testing/images.fake.js';
import { MemoryAttachments } from '../memory-attachments.service.js';
import { AttachmentTypes } from '../attachment-types.service.js';
import { imageAttachmentType } from '../image-attachment.utils.js';
import { ingestAttachmentBytes } from '../ingest.helper.js';

const types = new AttachmentTypes([imageAttachmentType()]);
const PNG = Uint8Array.from(Buffer.from(PNG_1X1_BASE64, 'base64'));

describe('ingestAttachmentBytes', () => {
  it('keeps the bytes as given, with the facts the type read and the name', async () => {
    const store = new MemoryAttachments();
    const stored = await ingestAttachmentBytes({
      types,
      store,
      file: { bytes: PNG, mediaType: 'image/png', name: 'pixel.png' },
    });

    expect(stored).toMatchObject({
      mediaType: 'image/png',
      name: 'pixel.png',
      bytes: PNG.byteLength,
      facts: { width: 1, height: 1 },
    });
    expect((await store.read(stored.attachment)).bytes).toEqual(PNG);
  });

  it('refuses what the base64 path refuses: a type nobody takes, bytes that are not the type, an empty or oversized file', async () => {
    const store = new MemoryAttachments();
    const refuse = (file: Parameters<typeof ingestAttachmentBytes>[0]['file']) =>
      ingestAttachmentBytes({ types, store, file });

    await expect(refuse({ bytes: PNG, mediaType: 'text/plain' })).rejects.toMatchObject({
      reason: 'unsupported_type',
    });
    await expect(
      refuse({ bytes: new Uint8Array([1, 2, 3]), mediaType: 'image/png' }),
    ).rejects.toMatchObject({ reason: 'invalid_attachment' });
    await expect(
      refuse({ bytes: new Uint8Array(0), mediaType: 'image/png' }),
    ).rejects.toMatchObject({ reason: 'invalid_attachment' });
    await expect(
      refuse({ bytes: jpegHeader({ width: 1, height: 1 }), mediaType: 'image/png' }),
    ).rejects.toMatchObject({ reason: 'invalid_attachment' });
    await expect(
      refuse({ bytes: new Uint8Array(MAX_ATTACHMENT_BYTES + 1), mediaType: 'image/png' }),
    ).rejects.toMatchObject({ reason: 'invalid_attachment' });
    expect(store.size).toBe(0);
  });

  it('refuses a media type or a name that is not well formed', async () => {
    const store = new MemoryAttachments();

    await expect(
      ingestAttachmentBytes({ types, store, file: { bytes: PNG, mediaType: 'IMAGE/PNG' } }),
    ).rejects.toMatchObject({ reason: 'invalid_attachment' });
    await expect(
      ingestAttachmentBytes({
        types,
        store,
        file: { bytes: PNG, mediaType: 'image/png', name: '../x.png' },
      }),
    ).rejects.toMatchObject({ reason: 'invalid_attachment' });
    expect(store.size).toBe(0);
  });

  it('keeps nothing when the signal aborts before or during the put', async () => {
    const base = new MemoryAttachments();
    const controller = new AbortController();
    const store = {
      put: async (put: Parameters<MemoryAttachments['put']>[0]) => {
        controller.abort();

        return base.put(put);
      },
      info: (ref: Parameters<MemoryAttachments['info']>[0]) => base.info(ref),
      read: (ref: Parameters<MemoryAttachments['read']>[0]) => base.read(ref),
      delete: (ref: Parameters<MemoryAttachments['delete']>[0]) => base.delete(ref),
    };

    await expect(
      ingestAttachmentBytes({
        types,
        store: base,
        file: { bytes: PNG, mediaType: 'image/png' },
        signal: AbortSignal.abort(),
      }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    await expect(
      ingestAttachmentBytes({
        types,
        store,
        file: { bytes: PNG, mediaType: 'image/png' },
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(base.size).toBe(0);
  });
});
