import type { StopReason } from '@sheavly/core/message/message.types';

/** The Messages API version every call names (`anthropic-version`). */
export const ANTHROPIC_VERSION = '2023-06-01';

/** How errors name this API. */
export const MESSAGES_API = 'Anthropic Messages API';

/**
 * What the Messages API takes of an image sent as it is, checked against Anthropic's vision guide
 * (platform.claude.com/docs/en/build-with-claude/vision) on 2026-12-03: JPEG, PNG, GIF and WebP as
 * `base64` sources. One image may be up to 10 MB base64-encoded on the Claude API but 5 MB on
 * Amazon Bedrock and Claude on Google Cloud, and this adapter serves Bedrock and Azure too, so it
 * keeps to the lower 5 MB (5_242_880 characters). An image with a side over 8000 pixels is refused,
 * and past 2000 pixels a side when a request holds more than 20 images (the live API answers 400
 * for a side over 3000 there), and the API then refuses every later request of the conversation
 * that carries it. The side limit is the stricter 2000, so an image is scaled when it is kept,
 * before the conversation grows to many images, and one past it is named in text. The guide also
 * gives 100 images per request for 200k-context models and a 32 MB request, which the adapter does
 * not enforce: the loop's own budget (20 MiB raw per call, about 27 MiB base64) stays under the
 * request size, see `docs/backends.md`.
 */
export const MESSAGES_FILE_RULE = {
  api: MESSAGES_API,
  types: ['image/png', 'image/jpeg', 'image/gif', 'image/webp'],
  maxDataChars: 5_242_880,
  maxImageSide: 2_000,
} as const;

/** The fewest thinking tokens the API accepts for extended thinking. */
export const MIN_THINKING_BUDGET = 1024;

/**
 * The top-level `cache_control` that makes the API cache everything up to the last cacheable
 * block and move that point forward each turn, with the default 5 minute lifetime.
 */
export const PROMPT_CACHE_CONTROL = { type: 'ephemeral' } as const;

/** The API's stop reasons we treat as more than an ended turn; any other ends it normally. */
export const STOP_REASONS: Record<string, StopReason> = {
  tool_use: 'tool_use',
  max_tokens: 'max_tokens',
  model_context_window_exceeded: 'context_window_exceeded',
};
