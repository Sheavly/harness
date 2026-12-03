import { describe, expect, it } from 'vitest';
import type { StoredAttachment } from '@sheavly/protocol/attachment/attachment.types';
import { MAX_CHANNEL_ENTRY_CHARS } from '@sheavly/protocol/channel/channel.constants';
import { attachmentRefSchema } from '@sheavly/protocol/attachment/attachment.validator';
import { messageIdSchema } from '@sheavly/protocol/message/message.validator';
import { runStartedEntry } from '../node-channel-entries.utils.js';
import { MAX_TREE_ENTRY_CHARS } from '../nodes.constants.js';
import {
  promptRefusedEntry,
  promptStartedEntry,
  queueChangedEntry,
} from '../tree-channel-entries.utils.js';

const MESSAGE_ID = messageIdSchema.parse('0b9f6a1e-7c23-4d58-9a40-5e1d8f3b2c77');

/** A reference; `heavy` fills its facts with characters that cost two as JSON. */
function file(params: { n: number; heavy?: boolean }): StoredAttachment {
  const { n, heavy = false } = params;
  const facts = heavy
    ? Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`fact${i}`, '"'.repeat(200)]))
    : { width: 1, height: 1 };

  return {
    attachment: attachmentRefSchema.parse(
      `3f2b8c1e-5a47-4d90-8e16-7b9a2c4d${String(n).padStart(4, '0')}`,
    ),
    mediaType: 'image/png',
    name: `${'n'.repeat(250)}${n}`,
    bytes: 70,
    facts,
  };
}

const heavyFiles = (count: number) =>
  Array.from({ length: count }, (_, n) => file({ n, heavy: true }));
const light = (count: number) => Array.from({ length: count }, (_, n) => file({ n }));
const stamp = { position: 3, at: 10 };

describe('the run_started entry of a prompt with attachments', () => {
  const base = {
    channel: 'a1',
    cursor: 's1',
    at: 10,
    cause: 'prompt',
    messageId: MESSAGE_ID,
  } as const;

  it('holds the references beside the text, and a text of none for a prompt of only files', () => {
    const attachments = light(2);

    expect(runStartedEntry({ ...base, text: 'look', attachments })).toMatchObject({
      type: 'run_started',
      text: 'look',
      attachments,
    });
    expect(runStartedEntry({ ...base, text: '', attachments })).toMatchObject({
      text: '',
      attachments,
    });
  });

  it('leaves attachments out of the entry of a prompt with none, and of a wake', () => {
    expect(runStartedEntry({ ...base, text: 'plain' })).not.toHaveProperty('attachments');
    expect(runStartedEntry({ ...base, text: 'plain', attachments: [] })).not.toHaveProperty(
      'attachmentsOmitted',
    );
    expect(runStartedEntry({ ...base, cause: 'wake' })).not.toHaveProperty('attachments');
  });

  it('cuts the text before the references, and says when the references did not fit', () => {
    const fits = runStartedEntry({ ...base, text: 'x'.repeat(20_000), attachments: light(20) });

    expect(JSON.stringify(fits).length).toBeLessThanOrEqual(MAX_CHANNEL_ENTRY_CHARS);
    expect(fits).toHaveProperty('attachments');

    const omitted = runStartedEntry({ ...base, text: 'kept', attachments: heavyFiles(20) });

    expect(JSON.stringify(omitted).length).toBeLessThanOrEqual(MAX_CHANNEL_ENTRY_CHARS);
    expect(omitted).toMatchObject({ text: 'kept', attachmentsOmitted: true });
    expect(omitted).not.toHaveProperty('attachments');
  });
});

describe('the tree channel’s queue entries with attachments', () => {
  it('hold the references of each queued line and of the line that started or was refused', () => {
    const files = light(2);
    const queued = { queued: ['', 'next'], queuedAttachments: [files, []] };

    expect(queueChangedEntry({ ...stamp, ...queued })).toMatchObject(queued);
    expect(
      promptStartedEntry({
        ...stamp,
        messageId: MESSAGE_ID,
        text: '',
        attachments: files,
        ...queued,
      }),
    ).toMatchObject({ attachments: files, ...queued });
    expect(
      promptRefusedEntry({
        ...stamp,
        messageId: MESSAGE_ID,
        text: 'x',
        attachments: files,
        error: 'no',
        ...queued,
      }),
    ).toMatchObject({ attachments: files });
  });

  it('are what they were for a queue of text: no attachment field at all', () => {
    const entry = queueChangedEntry({ ...stamp, queued: ['a', 'b'] });

    expect(entry).not.toHaveProperty('queuedAttachments');
    expect(entry).not.toHaveProperty('attachmentsOmitted');
  });

  it('leave the references out and say so when a hundred of them do not fit, keeping the text', () => {
    const lists = [heavyFiles(20), heavyFiles(20), heavyFiles(20), heavyFiles(20), heavyFiles(20)];
    const entry = queueChangedEntry({
      ...stamp,
      queued: ['a', 'b', 'c', 'd', 'e'],
      queuedAttachments: lists,
    });

    expect(JSON.stringify(entry).length).toBeLessThanOrEqual(MAX_TREE_ENTRY_CHARS);
    expect(entry).toMatchObject({ queued: ['a', 'b', 'c', 'd', 'e'], attachmentsOmitted: true });
    expect(entry).not.toHaveProperty('queuedAttachments');
  });
});
