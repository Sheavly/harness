import { z } from 'zod';
import { attachmentRefSchema } from '../attachment/attachment.validator.js';
import {
  EXTENSION_NAME_PATTERN,
  MAX_EXTENSION_NAME_CHARS,
} from '../extension/extension.constants.js';
import { extensionQualifiedNameSchema, jsonValueSchema } from '../extension/extension.validator.js';
import { nodeIdSchema } from '../node/node.validator.js';
import {
  COMPONENT_ID_PATTERN,
  FIELD_NAME_PATTERN,
  MAX_ACTION_PAYLOAD_BYTES,
  MAX_ALT_CHARS,
  MAX_INLINE_RUNS,
  MAX_INLINE_TEXT_CHARS,
  MAX_INVOCATION_VALUES,
  MAX_INVOCATION_VALUES_BYTES,
  MAX_LINK_URL_CHARS,
  MAX_RUN_TEXT_CHARS,
  MAX_SOURCE_ENTRY_TYPES,
  MAX_TEXT_REF_CHARS,
  PLAIN_URL_PATTERN,
  SIZES,
  TONES,
  VIEW_KEY_PATTERN,
  WIDTH_CLASSES,
} from './view.constants.js';
import { mediaInputBatchSchema } from './media-input.validator.js';
import { isJsonWithinBounds } from './view-json-bounds.utils.js';
import { isLinkUrl } from './view-link.utils.js';

/** A component's id, unique within one view. */
export const componentIdSchema = z.string().regex(COMPONENT_ID_PATTERN).brand<'ComponentId'>();

/** A view's key, unique per owner. */
export const viewKeySchema = z.string().regex(VIEW_KEY_PATTERN);

/** A field, column or cell name. */
export const fieldNameSchema = z.string().regex(FIELD_NAME_PATTERN);

export const toneSchema = z.enum(TONES);

export const sizeSchema = z.enum(SIZES);

export const widthClassSchema = z.enum(WIDTH_CLASSES);

/**
 * Where a link may point. The UI always shows the destination. A URL is `http`, `https` or
 * `mailto` only: `javascript:`, `file:`, `data:` and every other scheme are refused here, so a UI
 * never has to decide.
 */
export const linkTargetSchema = z.union([
  z.strictObject({
    url: z
      .string()
      .max(MAX_LINK_URL_CHARS)
      .regex(PLAIN_URL_PATTERN, 'must hold no whitespace or control characters')
      .refine(isLinkUrl, { message: 'must be an http, https or mailto URL' }),
  }),
  z.strictObject({ attachment: attachmentRefSchema }),
  z.strictObject({ node: nodeIdSchema }),
  z.strictObject({ view: viewKeySchema }),
]);

/** A piece of inline text with its own style: the only place text styling happens. */
export const runSchema = z.strictObject({
  text: z.string().max(MAX_RUN_TEXT_CHARS),
  tone: toneSchema.exactOptional(),
  strong: z.boolean().exactOptional(),
  em: z.boolean().exactOptional(),
  code: z.boolean().exactOptional(),
  href: linkTargetSchema.exactOptional(),
});

/** Runs of inline text, as a table cell or a log line holds them. */
export const runsSchema = z.array(runSchema).max(MAX_INLINE_RUNS);

/** Inline text: a plain string, or runs. */
export const inlineSchema = z.union([z.string().max(MAX_INLINE_TEXT_CHARS), runsSchema]);

/** Text kept inline (at most 48,000 characters) or as an attachment the UI loads as UTF-8. */
export const textRefSchema = z.union([
  z.string().max(MAX_TEXT_REF_CHARS),
  z.strictObject({ attachment: attachmentRefSchema }),
]);

/** The fields every component has. Spread into each component's object. */
export const baseShape = {
  id: componentIdSchema.exactOptional(),
  alt: z.string().max(MAX_ALT_CHARS).exactOptional(),
};

/**
 * `schema` behind the bounds of the JSON a view carries (`isJsonWithinBounds`): a value over
 * `maxBytes` or `MAX_VIEW_JSON_DEPTH` is refused as `too_big` BEFORE `schema` reads it, so a
 * hostile value never reaches a recursive parse and `safeParse` never throws on it.
 */
export function boundedJson<T extends z.ZodType>(params: { maxBytes: number; schema: T }) {
  const { maxBytes, schema } = params;

  return z
    .unknown()
    .superRefine((value, context) => {
      if (!isJsonWithinBounds({ value, maxBytes })) {
        context.addIssue({
          code: 'too_big',
          origin: 'json',
          maximum: maxBytes,
          message: 'too_big',
        });
      }
    })
    .pipe(schema);
}

/** A JSON value of at most `MAX_ACTION_PAYLOAD_BYTES` serialized bytes and `MAX_VIEW_JSON_DEPTH` levels. */
const payloadSchema = boundedJson({ maxBytes: MAX_ACTION_PAYLOAD_BYTES, schema: jsonValueSchema });

const valuesSchema = boundedJson({
  maxBytes: MAX_INVOCATION_VALUES_BYTES,
  schema: z
    .record(fieldNameSchema, jsonValueSchema)
    .refine((values) => Object.keys(values).length <= MAX_INVOCATION_VALUES, {
      message: `must hold at most ${MAX_INVOCATION_VALUES} values`,
    }),
});

/**
 * What a component triggers. The owner is never in it: it is the view's stamped owner, so a view
 * cannot reach another extension's action. `name` must be one of the owner's declared actions
 * (checked by the host, not here).
 */
export const actionRefSchema = z.strictObject({
  name: z.string().max(MAX_EXTENSION_NAME_CHARS).regex(EXTENSION_NAME_PATTERN),
  payload: payloadSchema.exactOptional(),
});

/**
 * The one body a UI sends for any action. `input` is a media component's forwarded batch (at most
 * 64 events, never Escape); `component` then names the media component.
 */
export const actionInvocationSchema = z.strictObject({
  view: viewKeySchema,
  component: componentIdSchema,
  payload: payloadSchema.exactOptional(),
  values: valuesSchema.exactOptional(),
  input: mediaInputBatchSchema.exactOptional(),
});

/** What a `log` binds to: a node's output or an extension node's entries. */
export const nodeSourceRefSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('node-output'), node: nodeIdSchema }),
  z.strictObject({
    kind: z.literal('node-entries'),
    node: nodeIdSchema,
    types: z.array(extensionQualifiedNameSchema).max(MAX_SOURCE_ENTRY_TYPES).exactOptional(),
  }),
]);

/**
 * What a `media` component binds to: a live frame stream the extension declared in its manifest
 * (`<extension>.<name>`). A frame is presentation, never stored.
 */
export const framesSourceSchema = z.strictObject({
  kind: z.literal('frames'),
  stream: extensionQualifiedNameSchema,
});

/**
 * Live data a component binds to by reference: every kind there is. A component takes the kinds
 * that fit it (a `log` the node ones, a `media` frames), and a runtime has a handler for each.
 */
export const sourceRefSchema = z.discriminatedUnion('kind', [
  ...nodeSourceRefSchema.options,
  framesSourceSchema,
]);
