/**
 * What Chat Completions takes of an image sent as it is, checked against OpenAI's images and vision
 * guide (developers.openai.com/api/docs/guides/images-vision) on 2026-12-03: PNG, JPEG, WebP and
 * non-animated GIF, as a `data:` URL in an `image_url` part. The guide gives 512 MB for the whole
 * request and 1,500 images, far above the loop's own budget (20 MiB raw per call, about 27 MiB
 * base64), and states no size for one image; ChatGPT's help centre says 20 MB, which this
 * adapter keeps to (20_971_520 characters) since it serves Azure Foundry models whose limits are
 * not documented the same way. A tool message takes text only, so a tool's files follow in a user
 * message.
 */
export const CHAT_FILE_RULE = {
  api: 'Chat Completions API',
  types: ['image/png', 'image/jpeg', 'image/gif', 'image/webp'],
  maxDataChars: 20_971_520,
} as const;

/**
 * The most characters of a tool's name, and of a call id, the label over a tool's images repeats.
 * Both come off the wire (a third-party or MCP tool names itself), so the label stays one short
 * line whatever they hold.
 */
export const TOOL_LABEL_MAX = { name: 80, callId: 80 } as const;
