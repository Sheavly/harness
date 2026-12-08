import { describe, expect, it } from 'vitest';
import type { ProviderMessage } from '@sheavly/core/attachment/attachment.types';
import { toMessagesApiMessages } from '../../anthropic-messages/input.utils.js';
import { chatMessages } from '../../chat-completions/input.utils.js';
import { ModelApiError } from '../../errors/providers.errors.js';
import { toInputItems } from '../../responses/input.utils.js';
import { IMAGE_FIXTURES } from '../../testing/images.constants.js';
import { pngOfSize, resultOf, userWith } from '../../testing/images.fake.js';
import { splitNativeFiles } from '../native-parts.utils.js';

const rule = { api: 'Test API', types: ['image/png'], maxDataChars: 8 };
const pdf = { mediaType: 'application/pdf', name: 'doc.pdf', data: 'AAAA' };
const png = { mediaType: 'image/png', name: 'shot.png', data: 'AAAA' };

const adapters = {
  'Messages API': (message: ProviderMessage) =>
    toMessagesApiMessages({
      messages: [message],
      reasoningSource: undefined,
      instructions: undefined,
      tools: [],
    }),
  'Chat Completions': (message: ProviderMessage) =>
    chatMessages({ messages: [message], source: 'x', replayReasoning: false }),
  Responses: (message: ProviderMessage) => toInputItems({ message, reasoningSource: undefined }),
};

describe('an adapter given a native part of a media type it did not declare', () => {
  it.each(Object.entries(adapters))(
    '%s fails loudly and says what it takes, for a user and a tool message',
    (_, map) => {
      const messages = [
        userWith({ content: 'see', attachments: [pdf] }),
        resultOf({ id: 'c1', content: 'out', attachments: [pdf] }),
      ];

      for (const message of messages) {
        expect(() => map(message)).toThrow(ModelApiError);
        expect(() => map(message)).toThrow(
          /cannot send application\/pdf as it is \(it takes image\/png, image\/jpeg, image\/gif, image\/webp\)/,
        );
      }
    },
  );

  it.each(Object.entries(adapters))('%s still maps what it always did: text', (_, map) => {
    expect(() => map({ role: 'user', content: 'plain' })).not.toThrow();
    expect(() => map({ role: 'user', content: 'plain', attachments: [] })).not.toThrow();
  });

  it.each(Object.entries(adapters))('%s takes every image format it declares', (_, map) => {
    for (const image of Object.values(IMAGE_FIXTURES)) {
      expect(() => map(userWith({ content: 'see', attachments: [image] }))).not.toThrow();
    }
  });
});

describe('splitNativeFiles', () => {
  it('sends a file of a listed type and names nothing', () => {
    expect(
      splitNativeFiles({ message: userWith({ content: 'x', attachments: [png] }), rule }),
    ).toEqual({
      send: [png],
      lines: [],
    });
  });

  it('has nothing to send for an assistant message and for a message with no files', () => {
    const empty = { send: [], lines: [] };

    expect(
      splitNativeFiles({ message: { role: 'assistant', content: 'a', toolCalls: [] }, rule }),
    ).toEqual(empty);
    expect(splitNativeFiles({ message: { role: 'user', content: 'u' }, rule })).toEqual(empty);
  });

  it('names a file past the size in text instead of sending it', () => {
    const big = { ...png, data: 'A'.repeat(9) };
    const split = splitNativeFiles({
      message: userWith({ content: 'x', attachments: [big, png] }),
      rule,
    });

    expect(split.send).toEqual([png]);
    expect(split.lines).toEqual([
      '[File not shown: "shot.png" (image/png). It is too large for the model\'s API.]',
    ]);
  });

  it('names an image with a side past the rule in text, in either direction, and sends the rest', () => {
    const sideRule = { ...rule, maxDataChars: 1_000, maxImageSide: 8_000 };
    const tall = pngOfSize({ width: 1_200, height: 8_001 });
    const wide = pngOfSize({ width: 8_001, height: 1_200 });
    const limit = pngOfSize({ width: 8_000, height: 8_000 });
    const split = splitNativeFiles({
      message: userWith({ content: 'x', attachments: [tall, wide, limit] }),
      rule: sideRule,
    });

    expect(split.send).toEqual([limit]);
    expect(split.lines).toHaveLength(2);
    expect(split.lines[0]).toContain("more pixels than the model's API takes");
    expect(split.lines[0]).toContain('Resize or crop');
  });

  it('sends an image it cannot read the size of, and any image when the rule has no side limit', () => {
    const sideRule = { ...rule, maxImageSide: 8_000 };
    const tall = { ...pngOfSize({ width: 1, height: 20_000 }), data: 'AAAA' };

    expect(
      splitNativeFiles({ message: userWith({ content: 'x', attachments: [tall] }), rule: sideRule })
        .send,
    ).toEqual([tall]);
    expect(
      splitNativeFiles({
        message: userWith({
          content: 'x',
          attachments: [pngOfSize({ width: 1, height: 20_000 })],
        }),
        rule: { ...rule, maxDataChars: 1_000 },
      }).lines,
    ).toEqual([]);
  });

  it('sends no file of a tool error and names each in text', () => {
    const split = splitNativeFiles({
      message: resultOf({ id: 'c1', content: 'failed', attachments: [png], isError: true }),
      rule,
    });

    expect(split.send).toEqual([]);
    expect(split.lines).toEqual([
      '[File not shown: "shot.png" (image/png). The tool reported an error, so only its text is given.]',
    ]);
  });

  it('refuses a type the rule does not list before looking at anything else', () => {
    expect(() =>
      splitNativeFiles({ message: userWith({ content: 'x', attachments: [png, pdf] }), rule }),
    ).toThrow(/Test API cannot send application\/pdf as it is \(it takes image\/png\)/);
  });
});
