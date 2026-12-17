import type { ViewField } from '@sheavly/protocol/view/view.types';
import { PLAIN_NUMBER_PATTERN, WHOLE_NUMBER_STEP } from './catalogue.constants.js';

type TextField = Extract<ViewField, { kind: 'text' }>;
type NumberField = Extract<ViewField, { kind: 'number' }>;

/** A number as an attribute value when it is written in plain digits, else nothing: an exponent would not be read as the view meant. */
function plainNumber(value: number | undefined): string | undefined {
  if (value === undefined) return undefined;

  const written = String(value);

  return PLAIN_NUMBER_PATTERN.test(written) ? written : undefined;
}

/** The kind of input a text field is: an email or a URL field when its format says so, else plain text. */
export function textInputTypeOf(field: TextField): 'text' | 'email' | 'url' {
  if (field.format === 'email' || field.format === 'url') return field.format;

  return 'text';
}

/**
 * The `min`, `max` and `step` of a number field, each only when it is a plain number, and a step
 * of one for a field that takes whole numbers only. The page never checks them itself: the runtime
 * does, and says so in its own words.
 */
export function numberBoundsOf(field: NumberField): { min?: string; max?: string; step?: string } {
  const min = plainNumber(field.min);
  const max = plainNumber(field.max);
  const step = plainNumber(field.step) ?? (field.integer === true ? WHOLE_NUMBER_STEP : undefined);

  return {
    ...(min !== undefined && { min }),
    ...(max !== undefined && { max }),
    ...(step !== undefined && { step }),
  };
}
