import { describe, expect, it } from 'vitest';
import { AttachmentTypes } from '@sheavly/core/attachment/attachment-types.service';
import type { AttachmentType } from '@sheavly/core/attachment/attachment.types';
import { MemoryAttachments } from '@sheavly/core/attachment/memory-attachments.service';
import { presentMessages } from '@sheavly/core/attachment/present.helper';
import type { StoredAttachment } from '@sheavly/protocol/attachment/attachment.types';
import { attachmentRefSchema } from '@sheavly/protocol/attachment/attachment.validator';
import type { HistoryMessage } from '@sheavly/protocol/history/history.types';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import { attachmentTokens } from '../attachment-cost.utils.js';
import {
  ATTACHMENT_TEXT_ESTIMATE_CHARS,
  CHARS_PER_TOKEN,
  IMAGE_ATTACHMENT_TOKENS,
} from '../summary.constants.js';
import { estimateTokens } from '../summary.utils.js';

const fileOf = (params: { mediaType: string; bytes: number; name?: string }): StoredAttachment => ({
  attachment: attachmentRefSchema.parse(crypto.randomUUID()),
  ...params,
});

describe('attachmentTokens', () => {
  it('counts an image a flat amount, whatever its bytes and size say', () => {
    const small = fileOf({ mediaType: 'image/png', bytes: 70 });
    const big = fileOf({ mediaType: 'image/jpeg', bytes: 20_000_000 });

    expect(attachmentTokens(small)).toBe(IMAGE_ATTACHMENT_TOKENS);
    expect(attachmentTokens(big)).toBe(IMAGE_ATTACHMENT_TOKENS);
  });

  it('counts another file by its line and the text it could give, at most its own size', () => {
    const small = fileOf({ mediaType: 'text/csv', bytes: 400, name: 'a.csv' });
    const tokens = attachmentTokens(small);

    expect(tokens).toBeGreaterThanOrEqual(400 / CHARS_PER_TOKEN);
    expect(tokens).toBeLessThan((400 + 200) / CHARS_PER_TOKEN);
  });

  it('caps the text a large file could give at what one attachment shows', () => {
    const large = fileOf({ mediaType: 'application/pdf', bytes: 30_000_000 });

    expect(attachmentTokens(large)).toBeLessThan(
      (ATTACHMENT_TEXT_ESTIMATE_CHARS + 200) / CHARS_PER_TOKEN,
    );
    expect(attachmentTokens(large)).toBeGreaterThanOrEqual(
      ATTACHMENT_TEXT_ESTIMATE_CHARS / CHARS_PER_TOKEN,
    );
  });
});

describe('ATTACHMENT_TEXT_ESTIMATE_CHARS', () => {
  it('is the most file text the core really shows for one attachment (fails when the two drift)', async () => {
    // The core's constants are not public API, so what it shows is measured through its helper.
    const store = new MemoryAttachments();
    const type: AttachmentType = {
      name: 'drift.text',
      mediaTypes: ['application/x-drift'],
      inspect: () => ({}),
      toText: async () => 'x'.repeat(1_000_000),
    };
    const file = await store.put({ bytes: Buffer.from('x'), mediaType: 'application/x-drift' });
    const [message] = await presentMessages({
      types: new AttachmentTypes([type]),
      store,
      native: [],
      messages: [{ role: 'user', content: '', attachments: [file] }],
    });
    const shown = (message?.content.match(/x+/g) ?? []).reduce(
      (most, run) => Math.max(most, run.length),
      0,
    );

    expect(shown).toBe(ATTACHMENT_TEXT_ESTIMATE_CHARS);
  });
});

describe('estimateTokens with attachments', () => {
  const text = 'x'.repeat(40);

  it('adds each file of a user message and of a tool message to its text', () => {
    const image = fileOf({ mediaType: 'image/png', bytes: 70 });
    const user: HistoryMessage = { role: 'user', content: text, attachments: [image, image] };
    const tool: HistoryMessage = {
      role: 'tool',
      toolCallId: callIdSchema.parse('c'),
      content: text,
      isError: false,
      attachments: [image],
    };

    expect(estimateTokens(user)).toBe(10 + 2 * IMAGE_ATTACHMENT_TOKENS);
    expect(estimateTokens(tool)).toBe(10 + IMAGE_ATTACHMENT_TOKENS);
  });

  it('is what it was for a message with no files', () => {
    expect(estimateTokens({ role: 'user', content: text })).toBe(10);
    expect(estimateTokens({ role: 'user', content: text, attachments: [] })).toBe(10);
  });
});
