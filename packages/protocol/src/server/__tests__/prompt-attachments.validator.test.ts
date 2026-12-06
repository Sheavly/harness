import { describe, expect, it } from 'vitest';
import { MAX_QUEUED_ATTACHMENTS } from '../../attachment/attachment.constants.js';
import { promptStartedSchema, queueChangedSchema } from '../../queue/queue.validator.js';
import { queuedPromptsSchema, sendPromptRequestSchema } from '../server.validator.js';

const REF = '3f2b8c1e-5a47-4d90-8e16-7b9a2c4d6e01';
const MESSAGE_ID = '0b9f6a1e-7c23-4d58-9a40-5e1d8f3b2c77';
const stored = (attachment = REF) => ({
  attachment,
  mediaType: 'image/png',
  name: 'a.png',
  bytes: 70,
});
const inline = { mediaType: 'image/png', data: 'AAAA' };

describe('sendPromptRequestSchema with attachments', () => {
  it('takes inline data or a reference beside the text, or beside parts', () => {
    expect(
      sendPromptRequestSchema.safeParse({
        text: 'look',
        attachments: [inline, { attachment: REF }],
      }).success,
    ).toBe(true);
    expect(
      sendPromptRequestSchema.safeParse({
        parts: [{ type: 'skill', name: 'review' }],
        attachments: [inline],
      }).success,
    ).toBe(true);
  });

  it('lets the text be empty only with at least one attachment', () => {
    expect(sendPromptRequestSchema.safeParse({ text: '' }).success).toBe(false);
    expect(sendPromptRequestSchema.safeParse({ text: '', attachments: [] }).success).toBe(false);
    expect(sendPromptRequestSchema.safeParse({ parts: [] }).success).toBe(false);
    expect(sendPromptRequestSchema.safeParse({ text: '', attachments: [inline] }).success).toBe(
      true,
    );
    expect(sendPromptRequestSchema.safeParse({ parts: [], attachments: [inline] }).success).toBe(
      true,
    );
  });

  it('refuses 21 attachments, and an attachment that is both bytes and a reference', () => {
    expect(
      sendPromptRequestSchema.safeParse({
        text: 'x',
        attachments: Array.from({ length: 21 }, () => inline),
      }).success,
    ).toBe(false);
    expect(
      sendPromptRequestSchema.safeParse({
        text: 'x',
        attachments: [{ ...inline, attachment: REF }],
      }).success,
    ).toBe(false);
  });

  it('refuses a hostile media type, a path as a name and bytes that are not base64', () => {
    for (const bad of [
      { mediaType: 'Image/PNG', data: 'AAAA' },
      { mediaType: 'image/png', name: '../x.png', data: 'AAAA' },
      { mediaType: 'image/png', data: 'not base64!' },
    ]) {
      expect(sendPromptRequestSchema.safeParse({ text: 'x', attachments: [bad] }).success).toBe(
        false,
      );
    }
  });
});

describe('queuedPromptsSchema with attachments', () => {
  it('takes one list of references for each line, and a line of only attachments', () => {
    expect(
      queuedPromptsSchema.safeParse({
        queued: ['a', ''],
        queuedAttachments: [[], [stored()]],
      }).success,
    ).toBe(true);
  });

  it('refuses an empty line without an attachment, and lists that do not match the lines', () => {
    expect(queuedPromptsSchema.safeParse({ queued: [''] }).success).toBe(false);
    expect(
      queuedPromptsSchema.safeParse({ queued: ['', 'b'], queuedAttachments: [[], [stored()]] })
        .success,
    ).toBe(false);
    expect(queuedPromptsSchema.safeParse({ queued: ['a'], queuedAttachments: [] }).success).toBe(
      false,
    );
  });

  it('holds at most MAX_QUEUED_ATTACHMENTS references in all', () => {
    const lists = Array.from({ length: MAX_QUEUED_ATTACHMENTS / 20 + 1 }, () =>
      Array.from({ length: 20 }, () => stored()),
    );
    const lines = lists.map(() => 'line');

    expect(
      queuedPromptsSchema.safeParse({ queued: lines.slice(1), queuedAttachments: lists.slice(1) })
        .success,
    ).toBe(true);
    expect(queuedPromptsSchema.safeParse({ queued: lines, queuedAttachments: lists }).success).toBe(
      false,
    );
  });

  it('reads a queue written before attachments existed', () => {
    expect(queuedPromptsSchema.parse({ queued: ['old'] })).toEqual({ queued: ['old'] });
  });
});

describe('the queue entries with attachments', () => {
  it('carries the references a line started with, and those of the lines left', () => {
    const update = {
      type: 'prompt_started',
      messageId: MESSAGE_ID,
      text: '',
      attachments: [stored()],
      queued: ['next'],
      queuedAttachments: [[stored()]],
    };

    expect(promptStartedSchema.safeParse(update).success).toBe(true);
    expect(
      promptStartedSchema.safeParse({ ...update, queued: [''], queuedAttachments: [[]] }).success,
    ).toBe(false);
  });

  it('never carries bytes: an attachment of an update is a reference with the store’s facts', () => {
    const update = {
      type: 'queue_changed',
      queued: ['a'],
      queuedAttachments: [[{ ...stored(), data: 'AAAA' }]],
    };
    const parsed = queueChangedSchema.parse(update);

    expect(JSON.stringify(parsed)).not.toContain('AAAA');
  });
});
