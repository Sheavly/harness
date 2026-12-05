import {
  EMAIL_PATTERN,
  FIELD_MESSAGES,
  FIELD_URL_PROTOCOLS,
  FORBIDDEN_VALUE_NAME,
  IDENTIFIER_PATTERN,
  MAX_EMAIL_CHARS,
  MAX_FIELD_TEXT_CHARS,
  MAX_FIELD_URL_CHARS,
  MAX_IDENTIFIER_CHARS,
  MAX_PATTERN_INPUT_CHARS,
  MESSAGE_NUMBER_PLACEHOLDER,
  STEP_TOLERANCE,
} from './field.constants.js';
import { compilePattern } from './field-pattern.utils.js';
import { PLAIN_URL_PATTERN } from './view.constants.js';
import type { ViewField } from './view.types.js';

type Counted = { one: string; other: string };

/**
 * A message of the constraint language with its number filled in. The same words in every runtime
 * and for every value: the number is the constraint's (`String(n)`), never the value's.
 */
function say(params: { message: string | Counted; n: number }): string {
  const { message, n } = params;
  const template = typeof message === 'string' ? message : message[n === 1 ? 'one' : 'other'];

  return template.replace(MESSAGE_NUMBER_PLACEHOLDER, String(n));
}

/** Whether a value counts as not given: the form's empty state. */
function isAbsent(value: unknown): boolean {
  return value === undefined || value === null || value === '';
}

function isUrl(value: string): boolean {
  if (value.length > MAX_FIELD_URL_CHARS || !PLAIN_URL_PATTERN.test(value)) return false;

  return (
    URL.canParse(value) &&
    (FIELD_URL_PROTOCOLS as readonly string[]).includes(new URL(value).protocol)
  );
}

function formatMessage(params: { format: string; value: string }): string | undefined {
  const { format, value } = params;

  if (format === 'email') {
    const valid = value.length <= MAX_EMAIL_CHARS && EMAIL_PATTERN.test(value);

    return valid ? undefined : FIELD_MESSAGES.email;
  }

  if (format === 'url') return isUrl(value) ? undefined : FIELD_MESSAGES.url;

  const valid = value.length <= MAX_IDENTIFIER_CHARS && IDENTIFIER_PATTERN.test(value);

  return valid ? undefined : FIELD_MESSAGES.identifier;
}

function patternMessage(params: { pattern: { source: string; message: string }; value: string }) {
  const { pattern, value } = params;

  if (value.length > MAX_PATTERN_INPUT_CHARS) {
    return say({ message: FIELD_MESSAGES.atMostChars, n: MAX_PATTERN_INPUT_CHARS });
  }

  return compilePattern(pattern.source)?.test(value) ? undefined : pattern.message;
}

function checkText(params: { field: ViewComponentOfField<'text'>; value: unknown }) {
  const { field, value } = params;

  if (isAbsent(value)) return field.required ? FIELD_MESSAGES.required : undefined;

  if (typeof value !== 'string') return FIELD_MESSAGES.notText;

  if (field.minLength !== undefined && value.length < field.minLength) {
    return say({ message: FIELD_MESSAGES.atLeastChars, n: field.minLength });
  }

  const max = field.maxLength ?? MAX_FIELD_TEXT_CHARS;

  if (value.length > max) return say({ message: FIELD_MESSAGES.atMostChars, n: max });

  const format = field.format ? formatMessage({ format: field.format, value }) : undefined;

  if (format) return format;

  return field.pattern ? patternMessage({ pattern: field.pattern, value }) : undefined;
}

function isOnStep(params: { value: number; base: number; step: number }): boolean {
  const { value, base, step } = params;
  const steps = (value - base) / step;

  return Math.abs(steps - Math.round(steps)) <= STEP_TOLERANCE;
}

function checkNumber(params: { field: ViewComponentOfField<'number'>; value: unknown }) {
  const { field, value } = params;

  if (isAbsent(value)) return field.required ? FIELD_MESSAGES.required : undefined;

  if (typeof value !== 'number' || !Number.isFinite(value)) return FIELD_MESSAGES.notNumber;

  if (field.integer && !Number.isInteger(value)) return FIELD_MESSAGES.notWhole;

  if (field.min !== undefined && value < field.min) {
    return say({ message: FIELD_MESSAGES.atLeast, n: field.min });
  }

  if (field.max !== undefined && value > field.max) {
    return say({ message: FIELD_MESSAGES.atMost, n: field.max });
  }

  const onStep =
    field.step === undefined || isOnStep({ value, base: field.min ?? 0, step: field.step });

  return onStep ? undefined : say({ message: FIELD_MESSAGES.step, n: field.step ?? 0 });
}

function checkSelect(params: { field: ViewComponentOfField<'select'>; value: unknown }) {
  const { field, value } = params;

  if (isAbsent(value)) return field.required ? FIELD_MESSAGES.required : undefined;

  const isOption =
    typeof value === 'string' && field.options.some((option) => option.value === value);

  return isOption ? undefined : FIELD_MESSAGES.notOption;
}

function checkMultiselect(params: { field: ViewComponentOfField<'multiselect'>; value: unknown }) {
  const { field, value } = params;
  const chosen: unknown = value ?? [];

  if (!Array.isArray(chosen)) return FIELD_MESSAGES.notList;

  const known = new Set(field.options.map((option) => option.value));

  if (chosen.some((item) => typeof item !== 'string' || !known.has(item))) {
    return FIELD_MESSAGES.notOption;
  }

  if (new Set(chosen).size !== chosen.length) return FIELD_MESSAGES.repeatedOption;

  if (field.minItems !== undefined && chosen.length < field.minItems) {
    return say({ message: FIELD_MESSAGES.atLeastItems, n: field.minItems });
  }

  if (field.maxItems !== undefined && chosen.length > field.maxItems) {
    return say({ message: FIELD_MESSAGES.atMostItems, n: field.maxItems });
  }

  return undefined;
}

/** The field of one kind. */
type ViewComponentOfField<K extends ViewField['kind']> = Extract<ViewField, { kind: K }>;

/**
 * The fixed message for the first constraint a value breaks, or undefined when it holds. The
 * messages are the same in every runtime and never repeat the value. A UI validates locally for
 * immediate feedback; the extension's own action schema stays authoritative. Lengths count UTF-16
 * code units, as the schemas' caps do. A `pattern` must match the whole value, runs only on a
 * value of at most `MAX_PATTERN_INPUT_CHARS`; the schema only accepts a pattern inside the
 * pattern grammar, which bounds the work (see "Patterns" in docs/view.md).
 */
export function validateField(params: { field: ViewField; value: unknown }): string | undefined {
  const { field, value } = params;

  switch (field.kind) {
    case 'text':
      return checkText({ field, value });
    case 'number':
      return checkNumber({ field, value });
    case 'toggle':
      return isAbsent(value) || typeof value === 'boolean' ? undefined : FIELD_MESSAGES.notBoolean;
    case 'select':
      return checkSelect({ field, value });
    case 'multiselect':
      return checkMultiselect({ field, value });
  }
}

/**
 * The message of every field whose value breaks a constraint, by field name. A name in `values`
 * that no field has is not this function's business (the host checks it against the form).
 */
export function validateValues(params: {
  fields: readonly ViewField[];
  values: Record<string, unknown>;
}): Record<string, string> {
  const { fields, values } = params;
  const errors: Record<string, string> = {};
  // `__proto__` as an own key survives `JSON.parse` but is dropped by a copy: refuse the values.
  const hostile = Object.hasOwn(values, FORBIDDEN_VALUE_NAME);

  for (const field of fields) {
    // An own read only: `values.constructor` is a function, not a value the user gave.
    const value = Object.hasOwn(values, field.name) ? values[field.name] : undefined;
    const message = hostile ? FIELD_MESSAGES.invalidName : validateField({ field, value });

    if (message !== undefined) errors[field.name] = message;
  }

  return errors;
}
