import { describe, expect, it } from 'vitest';
import {
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENTS_PER_MESSAGE,
  MAX_MESSAGE_ATTACHMENT_BYTES,
} from '../../attachment/attachment.constants.js';
import { messageSchema, summaryMessageSchema } from '../message.validator.js';
import { historyMessageSchema } from '../../history/history.validator.js';

const checkpoint = {
  role: 'summary',
  sections: [{ id: 'goal', title: 'Goal', body: 'Fix the invoice total.' }],
  kept: 12,
  summarized: 40,
  covered: 5,
  summarizer: 'model',
  at: 1,
};

describe('the summary message', () => {
  it('accepts a checkpoint with sections, a kept count and what wrote it', () => {
    expect(summaryMessageSchema.parse(checkpoint)).toEqual(checkpoint);
  });

  it('accepts a checkpoint with no sections and nothing newly summarized', () => {
    const empty = { ...checkpoint, sections: [], kept: 1, summarized: 0 };

    expect(summaryMessageSchema.parse(empty)).toEqual(empty);
  });

  it('requires where coverage ends, and leaves the folded-in checkpoint optional', () => {
    const { covered: _covered, ...uncovered } = checkpoint;

    expect(summaryMessageSchema.safeParse(uncovered).success).toBe(false);
    expect(summaryMessageSchema.safeParse({ ...checkpoint, covered: 0 }).success).toBe(false);
    expect(summaryMessageSchema.parse(checkpoint)).not.toHaveProperty('incorporated');
    expect(summaryMessageSchema.parse({ ...checkpoint, incorporated: 3 }).incorporated).toBe(3);
  });

  it('refuses to keep nothing, since the latest user message is always kept', () => {
    expect(summaryMessageSchema.safeParse({ ...checkpoint, kept: 0 }).success).toBe(false);
  });

  it('refuses two sections with the same id', () => {
    const twice = {
      ...checkpoint,
      sections: [
        { id: 'goal', title: 'Goal', body: 'a' },
        { id: 'goal', title: 'Again', body: 'b' },
      ],
    };

    expect(summaryMessageSchema.safeParse(twice).success).toBe(false);
  });

  it('rejects a negative count, a section without an id, and a missing summarizer', () => {
    expect(summaryMessageSchema.safeParse({ ...checkpoint, kept: -1 }).success).toBe(false);
    expect(
      summaryMessageSchema.safeParse({
        ...checkpoint,
        sections: [{ id: '', title: 'x', body: 'y' }],
      }).success,
    ).toBe(false);

    const { summarizer: _removed, ...unnamed } = checkpoint;

    expect(summaryMessageSchema.safeParse(unnamed).success).toBe(false);
  });
});

describe('who wrote a user message', () => {
  it('accepts `origin: user` and no other origin, in both schemas', () => {
    for (const schema of [messageSchema, historyMessageSchema]) {
      expect(schema.safeParse({ role: 'user', origin: 'user', content: 'hi' }).success).toBe(true);
      expect(schema.safeParse({ role: 'user', content: 'hi' }).success).toBe(true);
      expect(schema.safeParse({ role: 'user', origin: 'agent', content: 'hi' }).success).toBe(
        false,
      );
    }
  });
});

describe('the attachments of a message', () => {
  const image = () => ({
    attachment: crypto.randomUUID(),
    mediaType: 'image/png',
    bytes: 2048,
    facts: { width: 640, height: 480 },
  });
  const pdf = () => ({
    attachment: crypto.randomUUID(),
    mediaType: 'application/pdf',
    name: 'report.pdf',
    bytes: 90_000,
  });
  const toolResult = { role: 'tool', toolCallId: 'c1', content: 'shot', isError: false };

  it('are references, on a tool result and on a user message, in both schemas', () => {
    for (const schema of [messageSchema, historyMessageSchema]) {
      const attachments = [image(), pdf()];

      expect(schema.safeParse({ ...toolResult, attachments }).success).toBe(true);
      expect(schema.safeParse({ role: 'user', content: 'see', attachments }).success).toBe(true);
    }
  });

  it('never hold the bytes: an inline attachment is not a stored one', () => {
    const inline = { mediaType: 'image/png', data: 'aGk=' };

    expect(messageSchema.safeParse({ ...toolResult, attachments: [inline] }).success).toBe(false);
  });

  it('are refused past the count and the total size a message may carry', () => {
    const many = Array.from({ length: MAX_ATTACHMENTS_PER_MESSAGE + 1 }, image);
    const heavy = Array.from(
      { length: Math.ceil(MAX_MESSAGE_ATTACHMENT_BYTES / MAX_ATTACHMENT_BYTES) + 1 },
      () => ({ ...pdf(), bytes: MAX_ATTACHMENT_BYTES }),
    );

    expect(messageSchema.safeParse({ ...toolResult, attachments: many }).success).toBe(false);
    expect(messageSchema.safeParse({ ...toolResult, attachments: heavy }).success).toBe(false);
  });
});

describe('what a model is sent versus what is stored', () => {
  it('stores a checkpoint in history but never sends one: the model schema refuses it', () => {
    expect(historyMessageSchema.safeParse(checkpoint).success).toBe(true);
    expect(messageSchema.safeParse(checkpoint).success).toBe(false);
  });

  it('keeps the other roles in both, and refuses an unknown one', () => {
    for (const schema of [messageSchema, historyMessageSchema]) {
      expect(schema.safeParse({ role: 'user', content: 'hi' }).success).toBe(true);
      expect(schema.safeParse({ role: 'system', content: 'hi' }).success).toBe(false);
    }
  });
});
