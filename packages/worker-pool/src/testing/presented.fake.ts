import { describe, expect, it } from 'vitest';
import { AttachmentTypes } from '@sheavly/core/attachment/attachment-types.service';
import { imageAttachmentType } from '@sheavly/core/attachment/image-attachment.utils';
import { ingestAttachment } from '@sheavly/core/attachment/ingest.helper';
import { MemoryAttachments } from '@sheavly/core/attachment/memory-attachments.service';
import { presentMessages } from '@sheavly/core/attachment/present.helper';
import { AttachmentError } from '@sheavly/core/errors/attachment.errors';
import type { FormatUnderTest } from './format-suite.types.js';
import { useTrackedPools } from './tracked-pools.fake.js';
import { testWorkerPool } from './worker-pool.fake.js';

/**
 * What the core makes of hostile text a file holds (a tag, a forged fence, an escape sequence, a C1
 * control, bidi and tag characters): none of the hidden characters is left in the body, a tag is
 * neutralized, and the fence the core drew is longer than any dash run the file could write.
 */
export function expectNeutralized(content: string): void {
  const body = content.split('\n').slice(2, -1).join('\n');

  for (const hidden of ['<', '\u001B', '\u202E', '\u{E0041}', '\u0085']) {
    expect(body).not.toContain(hidden);
  }

  expect(body).toContain('‹/tool_result>');

  const fence = /^(-{4,}) text of the attachment/u.exec(content.split('\n')[1] ?? '')?.[1] ?? '';

  expect(fence.length).toBeGreaterThan(3);
}

/**
 * The real core presentation over a real store and the real worker, for one format: `stored(bytes)`
 * is a store holding the file as an upload leaves it (checked by the type), and `shown(bytes)` is
 * what a model call carries in the message that holds it. The model reads what the core makes of
 * the extracted text, never what the file says in its own voice.
 */
export function presentedFor(format: FormatUnderTest) {
  const track = useTrackedPools();

  function freshTypes(): AttachmentTypes {
    const pool = track(testWorkerPool());
    const { reader } = format.readerOver({ pool });

    return new AttachmentTypes([imageAttachmentType(), format.type(reader)]);
  }

  async function stored(bytes: Uint8Array) {
    const types = freshTypes();
    const store = new MemoryAttachments();
    const attachment = await ingestAttachment({
      types,
      store,
      input: {
        mediaType: format.mediaType,
        name: format.fileName,
        data: Buffer.from(bytes).toString('base64'),
      },
    });

    return { types, store, attachment };
  }

  async function shown(bytes: Uint8Array) {
    const { types, store, attachment } = await stored(bytes);
    const presented = await presentMessages({
      types,
      store,
      native: [],
      messages: [{ role: 'user', content: '', attachments: [attachment] }],
    });
    const content = presented.map((message) => ('content' in message ? message.content : ''));

    return { stored: attachment, content: content.join('\n'), types, store };
  }

  /** What the upload says for `bytes`: the stored attachment, or the error it was refused with. */
  async function upload(bytes: Uint8Array) {
    return await ingestAttachment({
      types: freshTypes(),
      store: new MemoryAttachments(),
      input: { mediaType: format.mediaType, data: Buffer.from(bytes).toString('base64') },
    }).catch((caughtError: unknown) => caughtError);
  }

  /** The upload refuses what is no file of the format, as an invalid attachment. */
  function describeRefusedUploads(): void {
    describe(`what the ${format.label} upload refuses`, () => {
      it('refuses what is not a file of the format, an encrypted or a cut one, as invalid attachments', async () => {
        for (const bytes of format.refused) {
          expect(await upload(bytes)).toBeInstanceOf(AttachmentError);
          expect(await upload(bytes)).toMatchObject({ reason: 'invalid_attachment' });
        }
      });
    });
  }

  return { freshTypes, stored, shown, describeRefusedUploads };
}
