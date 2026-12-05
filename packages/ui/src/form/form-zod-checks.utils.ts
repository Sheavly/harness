import type { z } from 'zod';
import { FormFromZodError } from './form.errors.js';
import type { ItemConstraints, NumberConstraints, StringConstraints } from './form.types.js';

/** One check of a zod schema (`.min(2)`, `.regex(...)`, `.refine(...)`): its kind and its settings. */
type CheckInfo = { name: string; def: object };

/** A name read from zod's internals, for a message: text when it is text. */
function textOf(value: unknown): string {
  return typeof value === 'string' ? value : 'unknown';
}

function numberAt(params: { def: object; key: string; path: string }): number {
  const { def, key, path } = params;
  const value: unknown = Reflect.get(def, key);

  if (typeof value !== 'number') throw new FormFromZodError(path, `a check has no numeric ${key}`);

  return value;
}

/** How a refusal names a check: a `.refine()` is a check called `custom` in zod. */
function labelOf(name: string): string {
  return name === 'custom' ? 'a refinement (refine, superRefine)' : `the check "${name}"`;
}

function checksOf(schema: z.core.$ZodType): CheckInfo[] {
  return (schema._zod.def.checks ?? []).map((check) => ({
    name: textOf(Reflect.get(check._zod.def, 'check')),
    def: check._zod.def,
  }));
}

/** What a `min_length`, `max_length` or `length_equals` check says, or `undefined` for another. */
function lengthOf(params: { check: CheckInfo; path: string }): ItemConstraints | undefined {
  const { check, path } = params;
  const { name, def } = check;

  if (name === 'min_length') return { minItems: numberAt({ def, key: 'minimum', path }) };

  if (name === 'max_length') return { maxItems: numberAt({ def, key: 'maximum', path }) };

  if (name !== 'length_equals') return undefined;

  const length = numberAt({ def, key: 'length', path });

  return { minItems: length, maxItems: length };
}

function pickBound(params: {
  left: number | undefined;
  right: number | undefined;
  pick: (left: number, right: number) => number;
}): number | undefined {
  const { left, right, pick } = params;

  if (left === undefined) return right;

  return right === undefined ? left : pick(left, right);
}

/** The bounds so far, tightened by one more length check. */
function tighten(params: { found: ItemConstraints; next: ItemConstraints }): ItemConstraints {
  const { found, next } = params;
  const minItems = pickBound({ left: found.minItems, right: next.minItems, pick: Math.max });
  const maxItems = pickBound({ left: found.maxItems, right: next.maxItems, pick: Math.min });

  return {
    ...(minItems === undefined ? {} : { minItems }),
    ...(maxItems === undefined ? {} : { maxItems }),
  };
}

/** The length bounds of a list schema; any other check is refused. */
export function itemConstraints(params: {
  schema: z.core.$ZodType;
  path: string;
}): ItemConstraints {
  const { schema, path } = params;
  let found: ItemConstraints = {};

  for (const check of checksOf(schema)) {
    const next = lengthOf({ check, path });

    if (next === undefined) {
      throw new FormFromZodError(path, `${labelOf(check.name)} cannot be expressed on a list`);
    }

    found = tighten({ found, next });
  }

  return found;
}

function withFormat(params: {
  check: CheckInfo;
  found: StringConstraints;
  path: string;
}): StringConstraints {
  const { check, found, path } = params;
  const format: unknown = Reflect.get(check.def, 'format');

  if (format === 'email' || format === 'url') {
    if (found.format !== undefined && found.format !== format) {
      throw new FormFromZodError(path, 'a text field has one format, not both email and url');
    }

    return { ...found, format };
  }

  const pattern: unknown = Reflect.get(check.def, 'pattern');

  if (format !== 'regex' || !(pattern instanceof RegExp)) {
    throw new FormFromZodError(path, `the string format "${textOf(format)}" cannot be expressed`);
  }

  if (found.pattern !== undefined) {
    throw new FormFromZodError(path, 'a text field has one regex, not several');
  }

  return { ...found, pattern };
}

/** `z.email()` and `z.url()` carry their format on the schema, not in a check. */
function stringChecksOf(schema: z.core.$ZodType): CheckInfo[] {
  const own: unknown = Reflect.get(schema._zod.def, 'format');
  const fromFormat: CheckInfo[] =
    typeof own === 'string' ? [{ name: 'string_format', def: schema._zod.def }] : [];

  return [...fromFormat, ...checksOf(schema)];
}

/** Length, format (email, url) and regex of a string schema; any other check is refused. */
export function stringConstraints(params: {
  schema: z.core.$ZodType;
  path: string;
}): StringConstraints {
  const { schema, path } = params;
  let found: StringConstraints = {};

  for (const check of stringChecksOf(schema)) {
    if (check.name === 'string_format') {
      found = withFormat({ check, found, path });
      continue;
    }

    const next = lengthOf({ check, path });

    if (next === undefined) {
      throw new FormFromZodError(path, `${labelOf(check.name)} cannot be expressed on text`);
    }

    const { minItems, maxItems } = tighten({
      found: { minItems: found.minLength, maxItems: found.maxLength },
      next,
    });

    found = {
      ...found,
      ...(minItems === undefined ? {} : { minLength: minItems }),
      ...(maxItems === undefined ? {} : { maxLength: maxItems }),
    };
  }

  return found;
}

function withNumberCheck(params: {
  check: CheckInfo;
  found: NumberConstraints;
  path: string;
}): NumberConstraints {
  const { check, found, path } = params;
  const { name, def } = check;

  if (name === 'greater_than' || name === 'less_than') {
    if (Reflect.get(def, 'inclusive') === false) {
      throw new FormFromZodError(
        path,
        'an exclusive bound (gt, lt) cannot be expressed: use min or max',
      );
    }

    const value = numberAt({ def, key: 'value', path });

    return { ...found, ...(name === 'greater_than' ? { min: value } : { max: value }) };
  }

  if (name === 'multiple_of') {
    if (found.step !== undefined) throw new FormFromZodError(path, 'only one multipleOf');

    return { ...found, step: numberAt({ def, key: 'value', path }) };
  }

  if (name === 'number_format' && Reflect.get(def, 'format') === 'safeint') {
    return { ...found, integer: true };
  }

  throw new FormFromZodError(path, `${labelOf(name)} cannot be expressed on a number`);
}

/** Bounds (inclusive only), whole numbers and a step of a number schema; any other check is refused. */
export function numberConstraints(params: {
  schema: z.core.$ZodType;
  path: string;
}): NumberConstraints {
  const { schema, path } = params;
  const own: unknown = Reflect.get(schema._zod.def, 'format');

  if (own !== undefined && own !== 'safeint') {
    throw new FormFromZodError(path, `the number format "${textOf(own)}" cannot be expressed`);
  }

  let found: NumberConstraints = own === 'safeint' ? { integer: true } : {};

  for (const check of checksOf(schema)) found = withNumberCheck({ check, found, path });

  return found;
}
