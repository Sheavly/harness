import { describe, expect, it } from 'vitest';
import { attachmentRefSchema } from '@sheavly/protocol/attachment/attachment.validator';
import { messageIdSchema } from '@sheavly/protocol/message/message.validator';
import { attachmentLine } from '../attachment-line.utils.js';
import { userMessagesSection } from '../user-messages.utils.js';

const ref = attachmentRefSchema.parse('0b3c9a4e-5d21-4f7a-9c60-1e8d2b7a6f35');
const file = { attachment: ref, mediaType: 'image/png', bytes: 70, name: 'sk-secret-1.png' };

describe('attachmentLine', () => {
  it('is the placeholder with its reference when there is nothing to redact', () => {
    expect(attachmentLine({ file })).toBe(
      `[attachment: sk-secret-1.png, image/png, 70 B] attachment=${ref}`,
    );
  });

  it('redacts the line when the caller has a redaction, like every other text it sends', () => {
    const line = attachmentLine({
      file,
      redact: (text) => text.replaceAll('sk-secret-1', '[hidden]'),
    });

    expect(line).toContain('[hidden].png');
    expect(line).not.toContain('sk-secret-1');
  });

  it('is the line the user-messages section holds for the same file', () => {
    const body = userMessagesSection().write({
      messages: [
        {
          role: 'user',
          id: messageIdSchema.parse('00000000-0000-4000-8000-000000000001'),
          content: 'see',
          attachments: [file],
        },
      ],
      previous: undefined,
    });

    expect(body).toBe(`- see\n  ${attachmentLine({ file })}`);
  });
});
