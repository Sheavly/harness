import { describe, expect, it } from 'vitest';
import type { StoredAttachment } from '@sheavly/protocol/attachment/attachment.types';
import { attachmentRefSchema } from '@sheavly/protocol/attachment/attachment.validator';
import { attachmentNoticesOf } from '../attachment-notices.helper.js';

const file = (mediaType: string, name?: string): StoredAttachment => ({
  attachment: attachmentRefSchema.parse('00000000-0000-4000-8000-0000000000ac'),
  mediaType,
  bytes: 10,
  ...(name && { name }),
});

describe('attachmentNoticesOf', () => {
  it('names an image to a provider that takes none, with the file’s name and a fixed reason', () => {
    expect(
      attachmentNoticesOf({ attachments: [file('image/png', 'a.png')], provider: { native: [] } }),
    ).toEqual([
      { attachment: file('image/png').attachment, name: 'a.png', reason: 'not_seen_by_model' },
    ]);
  });

  it('reads a provider that says nothing as one that takes nothing, as presentation does', () => {
    expect(attachmentNoticesOf({ attachments: [file('image/png')], provider: {} })).toHaveLength(1);
  });

  it('names nothing for an image the provider takes, and leaves the name out when there is none', () => {
    const provider = { native: ['image/png'] };

    expect(attachmentNoticesOf({ attachments: [file('image/png')], provider })).toEqual([]);
    expect(attachmentNoticesOf({ attachments: [file('image/gif')], provider })).toEqual([
      { attachment: file('image/gif').attachment, reason: 'not_seen_by_model' },
    ]);
  });

  it('never names a file with a text form, which the model reads as text', () => {
    const attachments = [
      file('application/pdf'),
      file('text/plain'),
      file('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'),
    ];

    expect(attachmentNoticesOf({ attachments, provider: { native: [] } })).toEqual([]);
  });
});
