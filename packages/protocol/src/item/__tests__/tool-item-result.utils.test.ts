import { describe, expect, it } from 'vitest';
import { attachmentRefSchema } from '../../attachment/attachment.validator.js';
import type { ToolMessage } from '../../message/message.types.js';
import { callIdSchema } from '../../message/message.validator.js';
import { toolItemResult } from '../item.utils.js';

const message: ToolMessage = {
  role: 'tool',
  toolCallId: callIdSchema.parse('c1'),
  content: 'out',
  isError: false,
  at: 1,
};
const file = {
  attachment: attachmentRefSchema.parse('0b3c9a4e-5d21-4f7a-9c60-1e8d2b7a6f35'),
  mediaType: 'image/png',
  bytes: 70,
};

describe('toolItemResult', () => {
  it('holds the text, the failure flag and the time, and nothing else for a plain result', () => {
    expect(toolItemResult({ message, artifacts: undefined, durationMs: 5 })).toStrictEqual({
      content: 'out',
      isError: false,
      durationMs: 5,
    });
  });

  it('adds the references of the files and the artifacts only when there are some', () => {
    const artifacts = [{ kind: 'file_read' }];

    expect(
      toolItemResult({ message: { ...message, attachments: [file] }, artifacts, durationMs: 5 }),
    ).toStrictEqual({
      content: 'out',
      isError: false,
      attachments: [file],
      artifacts,
      durationMs: 5,
    });
  });
});
