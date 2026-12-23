import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { mediaInvocationOf } from '../invocation.validator.js';

const mods = { shift: false, ctrl: false, alt: false, meta: false };
const pointer = { t: 'pointer', phase: 'move', x: 0.5, y: 0.5, button: 0, mods };
const base = { view: 'page', component: 'page' };

describe('mediaInvocationOf', () => {
  const schema = mediaInvocationOf();

  it('parses an invocation with a batch of input events', () => {
    const body = { ...base, input: [pointer, { t: 'text', text: 'hi' }] };

    expect(schema.parse(body)).toEqual(body);
  });

  it('requires the input, and takes no values', () => {
    expect(schema.safeParse(base).success).toBe(false);
    expect(schema.safeParse({ ...base, input: [pointer], values: { a: 1 } }).success).toBe(false);
  });

  it('refuses a batch over 64 events, a position outside the frame and Escape', () => {
    const many = Array.from({ length: 65 }, () => pointer);
    const key = { t: 'key', phase: 'down', key: 'Escape', code: 'Escape', mods };

    expect(schema.safeParse({ ...base, input: many }).success).toBe(false);
    expect(schema.safeParse({ ...base, input: [{ ...pointer, x: 1.5 }] }).success).toBe(false);
    expect(schema.safeParse({ ...base, input: [pointer, key] }).success).toBe(false);
  });

  it('applies the author’s payload schema, to the payload of the action reference', () => {
    const typed = mediaInvocationOf({ payload: z.strictObject({ tab: z.number() }) });

    expect(typed.parse({ ...base, payload: { tab: 1 }, input: [pointer] }).payload.tab).toBe(1);
    expect(typed.safeParse({ ...base, payload: { tab: 'x' }, input: [pointer] }).success).toBe(
      false,
    );
    expect(typed.safeParse({ ...base, input: [pointer] }).success).toBe(false);
  });
});
