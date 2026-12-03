import { describe, expect, it } from 'vitest';
import type { StoredAttachment } from '@sheavly/protocol/attachment/attachment.types';
import { attachmentRefSchema } from '@sheavly/protocol/attachment/attachment.validator';
import { messageIdSchema } from '@sheavly/protocol/message/message.validator';
import { inlineBase64CharsOf, refusedMediaTypeIn, totalBytesOf } from '../attachments.utils.js';
import type { QueuedLine } from '../conversations.types.js';
import { entriesOf, replaceLines, viewOf, withoutLine } from '../queued-lines.utils.js';

const id = (n: number) => messageIdSchema.parse(`00000000-0000-4000-8000-00000000000${String(n)}`);
const file = (n: number): StoredAttachment => ({
  attachment: attachmentRefSchema.parse(`1f2b8c1e-5a47-4d90-8e16-7b9a2c4d6e0${String(n)}`),
  mediaType: 'image/png',
  bytes: 70,
});
const line = (n: number, text: string, attachments: StoredAttachment[] = []): QueuedLine => ({
  text,
  attachments,
  messageId: id(n),
});

describe('the view of a queue', () => {
  it('has only the lines when none has files, as a queue always had', () => {
    expect(viewOf([line(1, 'a'), line(2, 'b')])).toEqual({ queued: ['a', 'b'] });
  });

  it('lists each line’s files, an empty list for a line with none, once any line has some', () => {
    expect(viewOf([line(1, 'a'), line(2, '', [file(1)])])).toEqual({
      queued: ['a', ''],
      queuedAttachments: [[], [file(1)]],
    });
  });

  it('reads a stored view back into entries, with no files for a document without them', () => {
    expect(entriesOf({ queued: ['a'] })).toEqual([{ text: 'a', attachments: [] }]);
    expect(entriesOf({ queued: ['', 'b'], queuedAttachments: [[file(1)], []] })).toEqual([
      { text: '', attachments: [file(1)] },
      { text: 'b', attachments: [] },
    ]);
  });
});

describe('replacing lines', () => {
  const mint = () => id(9);

  it('keeps the id of a line whose text and files match, and mints one for any other', () => {
    const current = [line(1, 'a', [file(1)]), line(2, 'a')];
    const { lines, dropped } = replaceLines({
      current,
      next: [
        { text: 'a', attachments: [] },
        { text: 'a', attachments: [file(2)] },
      ],
      mint,
    });

    expect(lines.map((each) => each.messageId)).toEqual([id(2), id(9)]);
    expect(dropped).toEqual([id(1)]);
  });

  it('reuses each old line once, so two identical lines keep their own ids', () => {
    const { lines, dropped } = replaceLines({
      current: [line(1, 'a'), line(2, 'a')],
      next: [
        { text: 'a', attachments: [] },
        { text: 'a', attachments: [] },
      ],
      mint,
    });

    expect(lines.map((each) => each.messageId)).toEqual([id(1), id(2)]);
    expect(dropped).toEqual([]);
  });

  it('drops a line the edit left out, and removes one by id', () => {
    expect(replaceLines({ current: [line(1, 'a', [file(1)])], next: [], mint }).dropped).toEqual([
      id(1),
    ]);
    expect(withoutLine({ lines: [line(1, 'a'), line(2, 'b')], messageId: id(1) })).toEqual([
      line(2, 'b'),
    ]);
  });
});

describe('what a prompt’s attachments hold before anything is decoded', () => {
  it('counts the inline base64 only, and finds the first media type the run does not take', () => {
    const inputs = [
      { mediaType: 'image/png', data: 'AAAA' },
      { attachment: file(1).attachment },
      { mediaType: 'application/pdf', data: 'BB' },
    ];

    expect(inlineBase64CharsOf(inputs)).toBe(6);
    expect(refusedMediaTypeIn({ inputs, takes: (type) => type.startsWith('image/') })).toBe(
      'application/pdf',
    );
    expect(refusedMediaTypeIn({ inputs, takes: () => true })).toBeUndefined();
    expect(totalBytesOf([file(1), file(2)])).toBe(140);
  });
});
