import { z } from 'zod';
import { attachmentRefSchema } from '../attachment/attachment.validator.js';
import { timestampSchema } from '../time/time.validator.js';
import {
  IMAGE_SIZES,
  LOG_ANSI_MODES,
  MAX_CODE_HIGHLIGHTS,
  MAX_IMAGE_ALT_CHARS,
  MAX_KV_ITEMS,
  MAX_LINK_LABEL_CHARS,
  MAX_LOG_LINE_RUNS,
  MAX_LOG_LINES,
  MAX_LOG_TAIL,
  PROGRESS_STATES,
  TEXT_WRAPS,
} from './component.constants.js';
import { LANGUAGE_PATTERN } from './view.constants.js';
import {
  baseShape,
  inlineSchema,
  linkTargetSchema,
  nodeSourceRefSchema,
  runSchema,
  sizeSchema,
  textRefSchema,
  toneSchema,
} from './view.validator.js';

export const dividerSchema = z.strictObject({ ...baseShape, type: z.literal('divider') });

export const textSchema = z.strictObject({
  ...baseShape,
  type: z.literal('text'),
  content: inlineSchema,
  size: sizeSchema.exactOptional(),
  tone: toneSchema.exactOptional(),
  wrap: z.enum(TEXT_WRAPS).exactOptional(),
});

const highlightSchema = z
  .strictObject({ from: z.int().min(1), to: z.int().min(1) })
  .refine(({ from, to }) => from <= to, { message: 'from must not exceed to', path: ['from'] });

export const codeSchema = z.strictObject({
  ...baseShape,
  type: z.literal('code'),
  text: textRefSchema,
  language: z.string().regex(LANGUAGE_PATTERN).exactOptional(),
  title: inlineSchema.exactOptional(),
  startLine: z.int().min(1).exactOptional(),
  highlight: z.array(highlightSchema).max(MAX_CODE_HIGHLIGHTS).exactOptional(),
  wrap: z.boolean().exactOptional(),
});

/** `value` is a number from 0 to 1, or `done` of `total`; absent means indeterminate. */
const progressValueSchema = z.union([
  z.number().min(0).max(1),
  z
    .strictObject({ done: z.int().min(0), total: z.int().min(0) })
    .refine(({ done, total }) => done <= total, { message: 'done must not exceed total' }),
]);

export const progressSchema = z.strictObject({
  ...baseShape,
  type: z.literal('progress'),
  value: progressValueSchema.exactOptional(),
  label: inlineSchema.exactOptional(),
  state: z.enum(PROGRESS_STATES),
});

export const linkSchema = z.strictObject({
  ...baseShape,
  type: z.literal('link'),
  to: linkTargetSchema,
  label: z.string().max(MAX_LINK_LABEL_CHARS).exactOptional(),
});

/** `alt` is required here, and shorter than a component's usual one. */
export const imageSchema = z.strictObject({
  ...baseShape,
  alt: z.string().min(1).max(MAX_IMAGE_ALT_CHARS),
  type: z.literal('image'),
  attachment: attachmentRefSchema,
  size: z.enum(IMAGE_SIZES).exactOptional(),
});

/** One line of an inline log: runs, already sanitised by the host; never a string with escapes. */
const logLineSchema = z.strictObject({
  text: z.array(runSchema).max(MAX_LOG_LINE_RUNS),
  tone: toneSchema.exactOptional(),
  at: timestampSchema.exactOptional(),
});

export const logSchema = z
  .strictObject({
    ...baseShape,
    type: z.literal('log'),
    title: inlineSchema.exactOptional(),
    lines: z.array(logLineSchema).max(MAX_LOG_LINES).exactOptional(),
    source: nodeSourceRefSchema.exactOptional(),
    ansi: z.enum(LOG_ANSI_MODES).exactOptional(),
    follow: z.boolean().exactOptional(),
    tail: z.int().min(1).max(MAX_LOG_TAIL).exactOptional(),
  })
  .refine(({ lines, source }) => (lines === undefined) !== (source === undefined), {
    message: 'a log has exactly one of lines and source',
  })
  .refine(({ ansi, source }) => ansi === undefined || source !== undefined, {
    message: 'ansi applies to a bound source only',
    path: ['ansi'],
  });

/** What a `kv` value or a table cell may be besides inline text: a core component with no children. */
export const leafComponentSchema = z.discriminatedUnion('type', [
  textSchema,
  progressSchema,
  linkSchema,
]);

export const kvSchema = z.strictObject({
  ...baseShape,
  type: z.literal('kv'),
  items: z
    .array(
      z.strictObject({ label: inlineSchema, value: z.union([inlineSchema, leafComponentSchema]) }),
    )
    .max(MAX_KV_ITEMS),
});
