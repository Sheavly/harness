import type {
  ProviderMessage,
  ResolvedAttachment,
} from '@sheavly/core/attachment/attachment.types';
import { splitNativeFiles, textWithLines } from '../http/native-parts.utils.js';
import { MESSAGES_FILE_RULE } from './messages.constants.js';

type Block = Record<string, unknown>;
type NonAssistant = Exclude<ProviderMessage, { role: 'assistant' }>;

function textBlocks(text: string): Block[] {
  return text ? [{ type: 'text', text }] : [];
}

/** An image as the Messages API takes one: the bytes in a `base64` source. */
function imageBlock(file: ResolvedAttachment): Block {
  return {
    type: 'image',
    source: { type: 'base64', media_type: file.mediaType, data: file.data },
  };
}

/**
 * A user message's content blocks: its images first, then its text, the order Anthropic's vision
 * guide says works best. A file left out of the request is named in the text.
 */
export function userBlocks(message: Extract<NonAssistant, { role: 'user' }>): Block[] {
  const { send, lines } = splitNativeFiles({ message, rule: MESSAGES_FILE_RULE });

  return [...send.map(imageBlock), ...textBlocks(textWithLines({ text: message.content, lines }))];
}

/**
 * A tool result's block. Without a file it is the text as it always was. With files its content is
 * a list of the text and then the images, which a `tool_result` takes; an error result sends text
 * only, with a line for each file it leaves out.
 */
export function toolResultBlock(message: Extract<NonAssistant, { role: 'tool' }>): Block {
  const { send, lines } = splitNativeFiles({ message, rule: MESSAGES_FILE_RULE });
  const text = textWithLines({ text: message.content, lines });
  const content = send.length === 0 ? text : [...textBlocks(text), ...send.map(imageBlock)];

  return {
    type: 'tool_result',
    tool_use_id: message.toolCallId,
    content,
    is_error: message.isError,
  };
}
