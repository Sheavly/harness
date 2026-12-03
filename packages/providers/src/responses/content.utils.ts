import type { ProviderMessage } from '@sheavly/core/attachment/attachment.types';
import { dataUrl, splitNativeFiles, textWithLines } from '../http/native-parts.utils.js';
import { CACHE_BREAKPOINT, RESPONSES_FILE_RULE } from './responses.constants.js';

type Block = Record<string, unknown>;

/**
 * The content of a user message or the `output` of a tool result: its text and the images it
 * sends, and lines naming any file left out (a file past the API's size, or any file of a tool
 * error, which is shown as text only).
 *
 * `cache` undefined sends a plain string when there is no image. Otherwise the text is a block
 * (so a message's form doesn't change when it stops being the boundary), the images follow it,
 * and `marked` puts a breakpoint on the last text block (the last block when there is none), which
 * ends the prefix the message is part of.
 */
export function inputContent(params: {
  message: Exclude<ProviderMessage, { role: 'assistant' }>;
  cache: { marked: boolean } | undefined;
}): string | Block[] {
  const { message, cache } = params;
  const { send, lines } = splitNativeFiles({ message, rule: RESPONSES_FILE_RULE });
  const text = textWithLines({ text: message.content, lines });

  if (send.length === 0 && !cache) return text;

  const blocks: Block[] = [
    ...(send.length === 0 || text ? [{ type: 'input_text', text }] : []),
    ...send.map((file) => ({ type: 'input_image', image_url: dataUrl(file) })),
  ];

  if (!cache?.marked) return blocks;

  const target = breakpointIndex(blocks);

  return blocks.map((block, index) =>
    index === target ? { ...block, prompt_cache_breakpoint: CACHE_BREAKPOINT } : block,
  );
}

/**
 * The documented `prompt_cache_breakpoint` field is described on `input_text` only, and hosts that
 * inherit the protocol (Azure, Bedrock) may reject it on an image, so it goes on the last text
 * block; a message of images alone has none, and keeps it on its last block.
 */
function breakpointIndex(blocks: Block[]): number {
  const lastText = blocks.findLastIndex((block) => block.type === 'input_text');

  return lastText === -1 ? blocks.length - 1 : lastText;
}
