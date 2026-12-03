import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  MAX_INLINE_ATTACHMENT_BASE64_CHARS,
  MAX_MESSAGE_INLINE_ATTACHMENT_BASE64_CHARS,
} from '@sheavly/protocol/attachment/attachment.constants';
import { describeCall, toolAttachmentsSchema, withDescription } from '../tool.validator.js';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';

const callId = callIdSchema.parse('1');

describe('withDescription', () => {
  const schema = withDescription(z.object({ text: z.string() }));

  it('preserves the shared model-visible description wording', () => {
    expect(z.toJSONSchema(schema)).toMatchObject({
      properties: {
        description: {
          type: 'string',
          minLength: 1,
          maxLength: 120,
          description:
            "Short plain-language summary of what you are doing, e.g. 'reading index.ts'. Shown to the user.",
        },
      },
    });
  });

  it('accepts input with a description and the tool fields', () => {
    expect(schema.parse({ description: 'echoing hi', text: 'hi' })).toEqual({
      description: 'echoing hi',
      text: 'hi',
    });
  });

  it('rejects a missing, empty or too long description', () => {
    expect(schema.safeParse({ text: 'hi' }).success).toBe(false);
    expect(schema.safeParse({ description: '', text: 'hi' }).success).toBe(false);
    expect(schema.safeParse({ description: 'x'.repeat(121), text: 'hi' }).success).toBe(false);
  });

  it("still rejects input the tool's own schema rejects", () => {
    expect(schema.safeParse({ description: 'echoing', text: 1 }).success).toBe(false);
  });
});

describe('toolAttachmentsSchema', () => {
  const file = (data: string) => ({ mediaType: 'text/csv', data });

  it('takes a few files, and none', () => {
    expect(toolAttachmentsSchema.safeParse([]).success).toBe(true);
    expect(toolAttachmentsSchema.safeParse([file('YSxi'), file('YSxi')]).success).toBe(true);
  });

  it('refuses files that are each small enough but too large together', () => {
    const big = file('A'.repeat(MAX_INLINE_ATTACHMENT_BASE64_CHARS));
    const count = Math.ceil(MAX_MESSAGE_INLINE_ATTACHMENT_BASE64_CHARS / big.data.length) + 1;

    expect(toolAttachmentsSchema.safeParse(Array.from({ length: count }, () => big)).success).toBe(
      false,
    );
  });
});

describe('toolAttachmentsSchema: order of checks', () => {
  it('measures the total before it parses any item, so oversized junk is refused by size', () => {
    const junk = {
      mediaType: 'not a media type',
      data: '!'.repeat(MAX_INLINE_ATTACHMENT_BASE64_CHARS),
    };
    const count = Math.ceil(MAX_MESSAGE_INLINE_ATTACHMENT_BASE64_CHARS / junk.data.length) + 1;
    const result = toolAttachmentsSchema.safeParse(Array.from({ length: count }, () => junk));

    expect(result.success).toBe(false);
    expect(result.error?.issues.map(({ message }) => message)).toEqual([
      'the files of one result hold too much data in all',
    ]);
  });
});

describe('describeCall', () => {
  it('reads the description off a call, falling back to the tool name', () => {
    expect(
      describeCall({ id: callId, name: 'echo', input: { description: 'echoing hi', text: 'hi' } }),
    ).toBe('echoing hi');
    expect(describeCall({ id: callId, name: 'echo', input: { text: 'hi' } })).toBe('echo');
    expect(describeCall({ id: callId, name: 'echo', input: { description: '' } })).toBe('echo');
    expect(describeCall({ id: callId, name: 'echo', input: 'not json' })).toBe('echo');
  });
});
