import { z } from 'zod';
import {
  BUTTON_STYLES,
  CONFIRM_TONES,
  MAX_BUTTON_LABEL_CHARS,
  MAX_CHOICE_OPTIONS,
  MAX_CONFIRM_LABEL_CHARS,
  MAX_FORM_FIELDS,
} from './component.constants.js';
import { fieldSchema, optionsSchema } from './field.validator.js';
import { actionRefSchema, baseShape, componentIdSchema, inlineSchema } from './view.validator.js';

/**
 * Interactive components require an `id`: the invocation names the component that triggered it.
 * A `danger` button belongs inside a `confirm`; that rule is the host's (it needs the whole tree
 * and the owner), not this schema's.
 */
const interactiveShape = () => ({ ...baseShape, id: componentIdSchema });

export const buttonSchema = z.strictObject({
  ...interactiveShape(),
  type: z.literal('button'),
  label: z.string().min(1).max(MAX_BUTTON_LABEL_CHARS),
  action: actionRefSchema,
  style: z.enum(BUTTON_STYLES).exactOptional(),
});

const submitSchema = z.strictObject({
  label: z.string().min(1).max(MAX_BUTTON_LABEL_CHARS),
  action: actionRefSchema,
});

const cancelSchema = z.strictObject({
  label: z.string().min(1).max(MAX_BUTTON_LABEL_CHARS),
  action: actionRefSchema.exactOptional(),
});

export const formSchema = z
  .strictObject({
    ...interactiveShape(),
    type: z.literal('form'),
    title: inlineSchema.exactOptional(),
    description: inlineSchema.exactOptional(),
    fields: z.array(fieldSchema).max(MAX_FORM_FIELDS),
    submit: submitSchema,
    cancel: cancelSchema.exactOptional(),
  })
  .refine(({ fields }) => new Set(fields.map(({ name }) => name)).size === fields.length, {
    message: 'field names must be unique',
    path: ['fields'],
  });

/** How many options a user picks: `min` and `max`, either optional. */
const multipleSchema = z
  .strictObject({ min: z.int().min(0).exactOptional(), max: z.int().min(1).exactOptional() })
  .refine(({ min, max }) => min === undefined || max === undefined || min <= max, {
    message: 'min must not exceed max',
    path: ['min'],
  });

export const choiceSchema = z
  .strictObject({
    ...interactiveShape(),
    type: z.literal('choice'),
    prompt: inlineSchema.exactOptional(),
    options: optionsSchema(MAX_CHOICE_OPTIONS),
    multiple: multipleSchema.exactOptional(),
    action: actionRefSchema,
  })
  .refine(({ multiple, options }) => (multiple?.min ?? 0) <= options.length, {
    message: 'multiple.min must not exceed the number of options',
    path: ['multiple'],
  });

/** What a `confirm` gates: one interactive component. */
const confirmableSchema = z.discriminatedUnion('type', [buttonSchema, formSchema, choiceSchema]);

/**
 * The must-honour gate: a UI shows the title and message and requires an explicit confirming
 * gesture before dispatching the child's action. A UI that does not know a gate like it shows its
 * fallback or `alt` and never its interactive children.
 */
export const confirmSchema = z.strictObject({
  ...interactiveShape(),
  type: z.literal('confirm'),
  title: inlineSchema,
  message: inlineSchema,
  confirmLabel: z.string().min(1).max(MAX_CONFIRM_LABEL_CHARS),
  cancelLabel: z.string().min(1).max(MAX_CONFIRM_LABEL_CHARS).exactOptional(),
  tone: z.enum(CONFIRM_TONES),
  child: confirmableSchema,
});
