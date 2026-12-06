import { z } from 'zod';
import { MAX_PATTERN_INPUT_CHARS } from '@sheavly/protocol/view/field.constants';
import { isUsablePattern } from '@sheavly/protocol/view/field-pattern.utils';
import type { ViewField, ViewOption } from '@sheavly/protocol/view/view.types';
import { FormFromZodError } from './form.errors.js';
import type { FormFieldOptions } from './form.types.js';
import { itemConstraints, numberConstraints, stringConstraints } from './form-zod-checks.utils.js';
import { hasTopLevelAlternation } from './form-zod-pattern.utils.js';

/** A key's schema with `.optional()` and `.default()` taken off, and what they said. */
type Slot = {
  inner: z.core.$ZodType;
  optional: boolean;
  hasDefault: boolean;
  defaultValue: unknown;
  description: string | undefined;
};

type FieldInput = { key: string; slot: Slot; options: FormFieldOptions };

function peel(slot: Slot): Slot {
  const { inner } = slot;
  const description = slot.description ?? z.globalRegistry.get(inner)?.description;

  if (inner instanceof z.ZodOptional) {
    return peel({ ...slot, inner: inner.unwrap(), optional: true, description });
  }

  if (inner instanceof z.ZodDefault) {
    const defaultValue: unknown = slot.hasDefault ? slot.defaultValue : inner._zod.def.defaultValue;

    return peel({ ...slot, inner: inner.unwrap(), hasDefault: true, defaultValue, description });
  }

  return { ...slot, description };
}

export function slotOf(schema: z.core.$ZodType): Slot {
  return peel({
    inner: schema,
    optional: false,
    hasDefault: false,
    defaultValue: undefined,
    description: undefined,
  });
}

/** The `name`, `label` and `help` every field has, and `required` when nothing may be left out. */
function baseOf(input: FieldInput) {
  const { key, slot, options } = input;
  const help = options.help ?? slot.description;

  return {
    name: key,
    label: options.label ?? key,
    ...(help === undefined ? {} : { help }),
  };
}

function requiredOf(slot: Slot): { required?: true } {
  return slot.optional || slot.hasDefault ? {} : { required: true };
}

/** The default, which must be of the kind the field holds. */
function defaultOf<T>(params: {
  slot: Slot;
  key: string;
  is: (value: unknown) => value is T;
  kind: string;
}): { default?: T } {
  const { slot, key, is, kind } = params;

  if (!slot.hasDefault) return {};

  if (!is(slot.defaultValue)) throw new FormFromZodError(key, `the default must be ${kind}`);

  return { default: slot.defaultValue };
}

const isString = (value: unknown): value is string => typeof value === 'string';
const isNumber = (value: unknown): value is number => typeof value === 'number';
const isBoolean = (value: unknown): value is boolean => typeof value === 'boolean';
const isStrings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every(isString);

/**
 * A regex becomes the field's pattern, which matches the WHOLE value: so the regex must say so
 * (`^...$`), have no flags, name its message, and fit the pattern grammar of the catalogue.
 */
function patternOf(params: {
  key: string;
  regex: RegExp;
  maxLength: number | undefined;
  message: string | undefined;
}): { pattern: { source: string; message: string } } {
  const { key, regex, maxLength, message } = params;
  const { source } = regex;

  if (regex.flags !== '') {
    throw new FormFromZodError(key, `the regex flags "${regex.flags}" cannot be expressed`);
  }

  if (!source.startsWith('^') || !source.endsWith('$') || source.endsWith('\\$')) {
    throw new FormFromZodError(
      key,
      'a regex must match the whole value: start it with ^ and end it with $',
    );
  }

  if (message === undefined) {
    throw new FormFromZodError(key, `a regex needs options.fields.${key}.patternMessage`);
  }

  if (maxLength === undefined || maxLength > MAX_PATTERN_INPUT_CHARS) {
    throw new FormFromZodError(
      key,
      `a regex needs a max length of at most ${String(MAX_PATTERN_INPUT_CHARS)}`,
    );
  }

  const inner = source.slice(1, -1);

  if (hasTopLevelAlternation(inner)) {
    throw new FormFromZodError(
      key,
      'a regex with a top-level | cannot drop its ^ and $: group it as ^(?:a|b)$',
    );
  }

  if (!isUsablePattern(inner)) {
    throw new FormFromZodError(key, 'the regex is outside the pattern grammar of the catalogue');
  }

  return { pattern: { source: inner, message } };
}

function textField(input: FieldInput): ViewField {
  const { key, slot, options } = input;
  const found = stringConstraints({ schema: slot.inner, path: key });

  return {
    kind: 'text',
    ...baseOf(input),
    ...requiredOf(slot),
    ...defaultOf({ slot, key, is: isString, kind: 'a string' }),
    ...(found.minLength === undefined ? {} : { minLength: found.minLength }),
    ...(found.maxLength === undefined ? {} : { maxLength: found.maxLength }),
    ...(found.format === undefined ? {} : { format: found.format }),
    ...(options.multiline === undefined ? {} : { multiline: options.multiline }),
    ...(options.placeholder === undefined ? {} : { placeholder: options.placeholder }),
    ...(found.pattern === undefined
      ? {}
      : patternOf({
          key,
          regex: found.pattern,
          maxLength: found.maxLength,
          message: options.patternMessage,
        })),
  };
}

function numberField(input: FieldInput): ViewField {
  const { key, slot } = input;
  const found = numberConstraints({ schema: slot.inner, path: key });

  // zod counts a multiple from 0, the catalogue's step from `min`: they agree only then.
  if (found.step !== undefined && found.min !== undefined && found.min % found.step !== 0) {
    throw new FormFromZodError(key, 'a multipleOf with a min that is not a multiple of it');
  }

  return {
    kind: 'number',
    ...baseOf(input),
    ...requiredOf(slot),
    ...defaultOf({ slot, key, is: isNumber, kind: 'a number' }),
    ...found,
  };
}

function optionsOf(params: {
  key: string;
  values: readonly unknown[];
  labels: FormFieldOptions['optionLabels'];
}): ViewOption[] {
  const { key, values, labels } = params;

  return values.map((value) => {
    if (typeof value !== 'string') {
      throw new FormFromZodError(key, 'the options of an enum must be strings');
    }

    return {
      value,
      label: labels && Object.hasOwn(labels, value) ? (labels[value] ?? value) : value,
    };
  });
}

function selectField(params: { input: FieldInput; schema: z.ZodEnum }): ViewField {
  const { input, schema } = params;
  const { key, slot, options } = input;
  const values: readonly unknown[] = schema.options;
  const defaulted = defaultOf({ slot, key, is: isString, kind: 'one of the options' });

  if (defaulted.default !== undefined && !values.includes(defaulted.default)) {
    throw new FormFromZodError(key, 'the default must be one of the options');
  }

  return {
    kind: 'select',
    ...baseOf(input),
    ...requiredOf(slot),
    ...defaulted,
    options: optionsOf({ key, values, labels: options.optionLabels }),
  };
}

function multiselectField(params: { input: FieldInput; schema: z.ZodArray }): ViewField {
  const { input, schema } = params;
  const { key, slot, options } = input;
  const { element } = schema;

  if (!(element instanceof z.ZodEnum)) {
    throw new FormFromZodError(key, 'a list can only hold an enum (it becomes a multiselect)');
  }

  const values: readonly unknown[] = element.options;
  const { minItems, maxItems } = itemConstraints({ schema, path: key });

  return {
    kind: 'multiselect',
    ...baseOf(input),
    ...defaultOf({ slot, key, is: isStrings, kind: 'a list of options' }),
    ...(minItems === undefined ? {} : { minItems }),
    ...(maxItems === undefined ? {} : { maxItems }),
    options: optionsOf({ key, values, labels: options.optionLabels }),
  };
}

/** The form field of one key of the object, or the refusal naming the key. */
export function fieldOf(input: FieldInput): ViewField {
  const { key, slot } = input;
  const { inner } = slot;

  if (inner instanceof z.ZodBoolean) {
    return {
      kind: 'toggle',
      ...baseOf(input),
      ...defaultOf({ slot, key, is: isBoolean, kind: 'true or false' }),
    };
  }

  if (inner instanceof z.ZodEnum) return selectField({ input, schema: inner });

  if (inner instanceof z.ZodArray) return multiselectField({ input, schema: inner });

  const { type } = inner._zod.def;

  if (type === 'string') return textField(input);

  if (type === 'number') return numberField(input);

  throw new FormFromZodError(key, `a "${type}" cannot be a form field`);
}
