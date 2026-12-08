import type {
  ProviderMessage,
  ResolvedAttachment,
} from '@sheavly/core/attachment/attachment.types';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import { IMAGE_FIXTURES } from './images.constants.js';

/** Test-only: a user message of `content` with `attachments`. */
export function userWith(params: {
  content: string;
  attachments: ResolvedAttachment[];
}): ProviderMessage {
  return { role: 'user', ...params };
}

/**
 * Test-only: the PNG fixture with `width` and `height` written into its header. The bytes after it
 * are not a picture of that size, which is all a check that reads only the header needs.
 */
export function pngOfSize(size: { width: number; height: number }): ResolvedAttachment {
  const bytes = Buffer.from(IMAGE_FIXTURES.png.data, 'base64');

  bytes.writeUInt32BE(size.width, 16);
  bytes.writeUInt32BE(size.height, 20);

  return { ...IMAGE_FIXTURES.png, data: bytes.toString('base64') };
}

/** Test-only: an assistant turn that calls each of `calls` (id and tool name), with no text. */
export function callsOf(...calls: { id: string; name: string }[]): ProviderMessage {
  return {
    role: 'assistant',
    content: '',
    toolCalls: calls.map((call) => ({
      id: callIdSchema.parse(call.id),
      name: call.name,
      input: {},
    })),
  };
}

/** Test-only: a user image, then a tool call whose result is a WebP: the history caching tests resend. */
export function screenshotHistory(): ProviderMessage[] {
  return [
    userWith({ content: 'look', attachments: [IMAGE_FIXTURES.png] }),
    callsOf({ id: 'c1', name: 'screenshot' }),
    resultOf({ id: 'c1', content: 'shot', attachments: [IMAGE_FIXTURES.webp] }),
  ];
}

/** Test-only: `history` after one more exchange, as the next turn of a conversation sends it. */
export function withNextTurn(history: ProviderMessage[]): ProviderMessage[] {
  return [
    ...history,
    { role: 'assistant', content: 'ok', toolCalls: [] },
    { role: 'user', content: 'again' },
  ];
}

/** Test-only: the tool message answering call `id`. */
export function resultOf(params: {
  id: string;
  content: string;
  attachments?: ResolvedAttachment[];
  isError?: boolean;
}): ProviderMessage {
  const { id, content, attachments, isError = false } = params;

  return {
    role: 'tool',
    toolCallId: callIdSchema.parse(id),
    content,
    isError,
    ...(attachments && { attachments }),
  };
}
