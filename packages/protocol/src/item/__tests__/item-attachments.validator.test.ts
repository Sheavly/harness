import { describe, expect, it } from 'vitest';
import { MAX_ATTACHMENTS_PER_MESSAGE } from '../../attachment/attachment.constants.js';
import { attachmentRefSchema } from '../../attachment/attachment.validator.js';
import { itemIdSchema, itemSchema } from '../item.validator.js';

const file = (index: number) => ({
  attachment: attachmentRefSchema.parse(
    `0b3c9a4e-5d21-4f7a-9c60-1e8d2b7a6f${String(index).padStart(2, '0')}`,
  ),
  mediaType: 'image/png',
  name: 'shot.png',
  bytes: 70,
  facts: { width: 1, height: 1 },
});

const toolItem = (attachments: unknown) => ({
  kind: 'tool_call',
  id: itemIdSchema.parse('2f1c8a52-6a53-4a3b-9d62-0f4e1c1d9b11'),
  name: 'shoot',
  description: 'shooting',
  turn: 1,
  callId: 'c1',
  input: {},
  reason: 'completed',
  result: { content: 'shot', isError: false, durationMs: 3, attachments },
});

describe('the result of a tool item', () => {
  it('carries the references of the files the tool returned, as a message does', () => {
    const parsed = itemSchema.parse(toolItem([file(1), file(2)]));

    expect(parsed).toMatchObject({ result: { attachments: [file(1), file(2)] } });
  });

  it('holds none when the tool returned none, so a reader of an older log is unaffected', () => {
    const { attachments: _none, ...result } = toolItem([]).result;

    expect(itemSchema.safeParse({ ...toolItem([]), result }).success).toBe(true);
  });

  it('refuses more files than a message may hold, and a file with no reference', () => {
    const many = Array.from({ length: MAX_ATTACHMENTS_PER_MESSAGE + 1 }, (_, index) => file(index));

    expect(itemSchema.safeParse(toolItem(many)).success).toBe(false);
    expect(itemSchema.safeParse(toolItem([{ mediaType: 'image/png', bytes: 70 }])).success).toBe(
      false,
    );
  });
});
