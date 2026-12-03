import { describe, expect, it } from 'vitest';
import { attachmentRefSchema } from '@sheavly/protocol/attachment/attachment.validator';
import { itemIdSchema, itemSchema } from '@sheavly/protocol/item/item.validator';
import type { ToolMessage } from '@sheavly/protocol/message/message.types';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import { settledToolItem } from '../migration.utils.js';

const call = { id: callIdSchema.parse('c1'), name: 'shoot', input: { description: 'shooting' } };
const file = {
  attachment: attachmentRefSchema.parse('0b3c9a4e-5d21-4f7a-9c60-1e8d2b7a6f35'),
  mediaType: 'image/png',
  bytes: 70,
};
const item = (message: ToolMessage) =>
  settledToolItem({
    id: itemIdSchema.parse('2f1c8a52-6a53-4a3b-9d62-0f4e1c1d9b11'),
    event: { seq: 0, type: 'tool_result', call, description: 'shooting', message, durationMs: 4 },
    message,
    turn: 1,
  });

describe('a tool item rebuilt from an earlier channel’s event', () => {
  const base: ToolMessage = {
    role: 'tool',
    toolCallId: call.id,
    content: 'shot',
    isError: false,
    at: 1,
  };

  it('keeps the references of the files the tool returned', () => {
    const rebuilt = item({ ...base, attachments: [file] });

    expect(rebuilt).toMatchObject({ result: { content: 'shot', attachments: [file] } });
    expect(itemSchema.safeParse(rebuilt).success).toBe(true);
  });

  it('adds none to a result that had none', () => {
    expect(item(base)).not.toHaveProperty('result.attachments');
  });
});
