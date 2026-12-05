import { z } from 'zod';
import { MAX_OPTION_LABEL_CHARS, MAX_OPTION_VALUE_CHARS } from './component.constants.js';
import {
  FIELD_FORMATS,
  MAX_FIELD_HELP_CHARS,
  MAX_FIELD_LABEL_CHARS,
  MAX_FIELD_OPTIONS,
  MAX_FIELD_PLACEHOLDER_CHARS,
  MAX_FIELD_TEXT_CHARS,
  MAX_PATTERN_INPUT_CHARS,
  MAX_PATTERN_MESSAGE_CHARS,
  MAX_PATTERN_SOURCE_CHARS,
} from './field.constants.js';
import { isUsablePattern } from './field-pattern.utils.js';
import { fieldNameSchema, inlineSchema, toneSchema } from './view.validator.js';

/** One choice of a `choice`, a `select` or a `multiselect`. */
export const optionSchema = z.strictObject({
  value: z.string().min(1).max(MAX_OPTION_VALUE_CHARS),
  label: z.string().min(1).max(MAX_OPTION_LABEL_CHARS),
  description: inlineSchema.exactOptional(),
  tone: toneSchema.exactOptional(),
});

/** Options whose values are each used once, so a value names one option. */
export const optionsSchema = (max: number) =>
  z
    .array(optionSchema)
    .min(1)
    .max(max)
    .refine((options) => new Set(options.map(({ value }) => value)).size === options.length, {
      message: 'option values must be unique',
    });

const fieldBase = {
  name: fieldNameSchema,
  label: z.string().min(1).max(MAX_FIELD_LABEL_CHARS),
  help: z.string().max(MAX_FIELD_HELP_CHARS).exactOptional(),
};

const patternSchema = z.strictObject({
  source: z.string().max(MAX_PATTERN_SOURCE_CHARS).refine(isUsablePattern, {
    message: 'must be a valid ECMAScript `v`-flag pattern inside the pattern grammar',
  }),
  message: z.string().min(1).max(MAX_PATTERN_MESSAGE_CHARS),
});

const textFieldSchema = z
  .strictObject({
    ...fieldBase,
    kind: z.literal('text'),
    required: z.boolean().exactOptional(),
    default: z.string().max(MAX_FIELD_TEXT_CHARS).exactOptional(),
    minLength: z.int().min(0).max(MAX_FIELD_TEXT_CHARS).exactOptional(),
    maxLength: z.int().min(1).max(MAX_FIELD_TEXT_CHARS).exactOptional(),
    multiline: z.boolean().exactOptional(),
    placeholder: z.string().max(MAX_FIELD_PLACEHOLDER_CHARS).exactOptional(),
    format: z.enum(FIELD_FORMATS).exactOptional(),
    pattern: patternSchema.exactOptional(),
  })
  .refine(({ minLength, maxLength }) => (minLength ?? 0) <= (maxLength ?? Infinity), {
    message: 'minLength must not exceed maxLength',
    path: ['minLength'],
  })
  .refine(
    ({ pattern, maxLength }) => !pattern || (maxLength ?? Infinity) <= MAX_PATTERN_INPUT_CHARS,
    {
      message: `a pattern needs a maxLength of at most ${MAX_PATTERN_INPUT_CHARS}`,
      path: ['maxLength'],
    },
  );

const numberFieldSchema = z
  .strictObject({
    ...fieldBase,
    kind: z.literal('number'),
    required: z.boolean().exactOptional(),
    default: z.number().exactOptional(),
    min: z.number().exactOptional(),
    max: z.number().exactOptional(),
    step: z.number().positive().exactOptional(),
    integer: z.boolean().exactOptional(),
  })
  .refine(({ min, max }) => min === undefined || max === undefined || min <= max, {
    message: 'min must not exceed max',
    path: ['min'],
  });

const toggleFieldSchema = z.strictObject({
  ...fieldBase,
  kind: z.literal('toggle'),
  default: z.boolean().exactOptional(),
});

const selectFieldSchema = z.strictObject({
  ...fieldBase,
  kind: z.literal('select'),
  required: z.boolean().exactOptional(),
  default: z.string().max(MAX_OPTION_VALUE_CHARS).exactOptional(),
  options: optionsSchema(MAX_FIELD_OPTIONS),
});

const multiselectFieldSchema = z
  .strictObject({
    ...fieldBase,
    kind: z.literal('multiselect'),
    default: z.array(z.string().max(MAX_OPTION_VALUE_CHARS)).max(MAX_FIELD_OPTIONS).exactOptional(),
    options: optionsSchema(MAX_FIELD_OPTIONS),
    minItems: z.int().min(0).max(MAX_FIELD_OPTIONS).exactOptional(),
    maxItems: z.int().min(1).max(MAX_FIELD_OPTIONS).exactOptional(),
  })
  .refine(({ minItems, maxItems }) => (minItems ?? 0) <= (maxItems ?? Infinity), {
    message: 'minItems must not exceed maxItems',
    path: ['minItems'],
  })
  .refine(({ minItems, options }) => (minItems ?? 0) <= options.length, {
    message: 'minItems must not exceed the number of options',
    path: ['minItems'],
  });

/**
 * A form field, the one a prompt's answer form is made of too. The constraint language is closed and
 * declarative: `validateField` checks a value against it and words every failure the same way in
 * every runtime. `secret` is reserved (masked, never echoed, never stored in a view) and is
 * refused here until it is built.
 */
export const fieldSchema = z.discriminatedUnion('kind', [
  textFieldSchema,
  numberFieldSchema,
  toggleFieldSchema,
  selectFieldSchema,
  multiselectFieldSchema,
]);
