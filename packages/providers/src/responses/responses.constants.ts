/**
 * What the Responses API takes of an image sent as it is, checked against OpenAI's images and
 * vision and function calling guides (developers.openai.com/api/docs/guides/images-vision,
 * .../function-calling) on 2026-12-03: PNG, JPEG, WebP and non-animated GIF, as a `data:` URL in
 * an `input_image` item, in a user message and in a `function_call_output`'s `output` list (the
 * guide names image contents as a tool output; the item shape is from the API reference as
 * quoted by the community, not tried against each host). The guide gives 512 MB for the whole
 * request and 1,500 images, far above the loop's budget (20 MiB raw per call, about 27 MiB base64), and states no
 * size for one image; ChatGPT's help centre says 20 MB, which this adapter keeps to
 * (20_971_520 characters) since it serves Azure and Bedrock hosts with their own limits.
 */
export const RESPONSES_FILE_RULE = {
  api: 'Responses API',
  types: ['image/png', 'image/jpeg', 'image/gif', 'image/webp'],
  maxDataChars: 20_971_520,
} as const;

/** A request may create at most this many cache writes, so at most this many breakpoints. */
export const MAX_CACHE_BREAKPOINTS = 4;

/** Explicit-only mode: nothing is written to the cache except at a breakpoint we mark. */
export const EXPLICIT_CACHE_OPTIONS = { mode: 'explicit' } as const;

/** The marker on a content block that ends a cacheable prefix. */
export const CACHE_BREAKPOINT = { mode: 'explicit' } as const;
