import { describe, expect, it } from 'vitest';
import type { ProviderMessage } from '@sheavly/core/attachment/attachment.types';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import { toMessagesApiMessages } from '../../anthropic-messages/input.utils.js';
import { chatMessages } from '../../chat-completions/input.utils.js';
import { ModelApiError } from '../../errors/providers.errors.js';
import { toInputItems } from '../../responses/input.utils.js';
import { assertNoNativeParts } from '../native-parts.utils.js';

const withImage = (role: 'user' | 'tool'): ProviderMessage =>
  role === 'user'
    ? { role, content: 'see', attachments: [{ mediaType: 'image/png', data: 'AAAA' }] }
    : {
        role,
        toolCallId: callIdSchema.parse('c1'),
        content: 'shot',
        isError: false,
        attachments: [{ mediaType: 'image/png', data: 'AAAA' }],
      };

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

describe('an adapter given a native attachment part', () => {
  it.each(Object.entries(adapters))('%s fails loudly, for a user and a tool message', (_, map) => {
    for (const role of ['user', 'tool'] as const) {
      expect(() => map(withImage(role))).toThrow(ModelApiError);
      expect(() => map(withImage(role))).toThrow(/cannot send image\/png as it is/);
    }
  });

  it.each(Object.entries(adapters))('%s still maps what it did before: text', (_, map) => {
    expect(() => map({ role: 'user', content: 'plain' })).not.toThrow();
    expect(() => map({ role: 'user', content: 'plain', attachments: [] })).not.toThrow();
  });
});

describe('assertNoNativeParts', () => {
  it('lets an assistant message and a message with no parts through', () => {
    expect(() =>
      assertNoNativeParts({ role: 'assistant', content: 'a', toolCalls: [] }),
    ).not.toThrow();
    expect(() => assertNoNativeParts({ role: 'user', content: 'u' })).not.toThrow();
  });
});
