import { describe, expect, it } from 'vitest';
import type { StoredAttachment } from '@sheavly/protocol/attachment/attachment.types';
import { attachmentRefSchema } from '@sheavly/protocol/attachment/attachment.validator';
import { FAKE_ID, openOnFake } from '../../testing/remote-conversation.fake.js';

const BYTES = Uint8Array.from([137, 80, 78, 71, 1, 2, 3]);
const STORED: StoredAttachment = {
  attachment: attachmentRefSchema.parse('00000000-0000-4000-8000-0000000000ac'),
  mediaType: 'image/png',
  name: 'clipboard.png',
  bytes: BYTES.byteLength,
};

describe('RemoteConversation.upload', () => {
  it('uploads the file to this conversation and answers the record the backend kept', async () => {
    const { conversation, server } = await openOnFake({
      handlers: { uploadAttachment: () => STORED },
    });
    const stored = await conversation.upload({
      file: { bytes: BYTES, mediaType: 'image/png', name: 'clipboard.png' },
    });

    expect(stored).toEqual(STORED);
    expect(server.calls.at(-1)).toEqual({
      name: 'uploadAttachment',
      call: {
        params: { id: FAKE_ID },
        body: { bytes: BYTES, mediaType: 'image/png', name: 'clipboard.png' },
      },
    });
  });

  it('throws the backend’s refusal for the caller to say', async () => {
    const { conversation } = await openOnFake({
      handlers: { uploadAttachment: () => ({ refuse: { status: 415, code: 'unsupported_type' } }) },
    });

    await expect(
      conversation.upload({ file: { bytes: BYTES, mediaType: 'text/rtf' } }),
    ).rejects.toMatchObject({ name: 'AttachmentRefusedError', reason: 'unsupported_type' });
  });
});
