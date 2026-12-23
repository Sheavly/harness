import { z } from 'zod';
import {
  MAX_MEDIA_BATCH_EVENTS,
  MAX_MEDIA_KEY_CHARS,
  MAX_MEDIA_TEXT_CHARS,
  MAX_MEDIA_WHEEL_DELTA,
  MEDIA_KEY_PHASES,
  MEDIA_POINTER_BUTTONS,
  MEDIA_POINTER_PHASES,
} from './media.constants.js';
import { isEscapeKey, textHoldsControl, textHoldsEscape } from './media-escape.utils.js';

/** The modifier keys held during an event. */
const modsSchema = z.strictObject({
  shift: z.boolean(),
  ctrl: z.boolean(),
  alt: z.boolean(),
  meta: z.boolean(),
});

/**
 * A position in the frame, as a fraction of its width or height. A number that is not finite (NaN,
 * Infinity) or lies outside 0 to 1 is no position: nothing is clamped, since an event that was
 * outside the picture was never aimed at it.
 */
const fractionSchema = z.number().min(0).max(1);

const wheelDeltaSchema = z.number().min(-MAX_MEDIA_WHEEL_DELTA).max(MAX_MEDIA_WHEEL_DELTA);

/** A pointer event: where, which button, and what the button did (a `move` has the button held, or 0). */
const pointerSchema = z.strictObject({
  t: z.literal('pointer'),
  phase: z.enum(MEDIA_POINTER_PHASES),
  x: fractionSchema,
  y: fractionSchema,
  button: z.literal(MEDIA_POINTER_BUTTONS),
  mods: modsSchema,
});

const wheelSchema = z.strictObject({
  t: z.literal('wheel'),
  x: fractionSchema,
  y: fractionSchema,
  dx: wheelDeltaSchema,
  dy: wheelDeltaSchema,
  mods: modsSchema,
});

/**
 * A key event. Escape is never one: it releases the capture and goes nowhere, so a batch that
 * holds it is not a batch, whatever the sender claims (`isEscapeKey` names every spelling).
 */
const keySchema = z
  .strictObject({
    t: z.literal('key'),
    phase: z.enum(MEDIA_KEY_PHASES),
    key: z.string().min(1).max(MAX_MEDIA_KEY_CHARS),
    code: z.string().min(1).max(MAX_MEDIA_KEY_CHARS).exactOptional(),
    mods: modsSchema,
  })
  .refine(({ key, code, mods }) => !isEscapeKey({ key, code, ctrl: mods.ctrl }), {
    message: 'Escape is never forwarded',
    path: ['key'],
  });

/**
 * Typed or pasted text (an IME's result, a paste). The Escape character is never in it, nor any
 * other control character but a tab and a line feed (the C1 controls included).
 */
const textSchema = z
  .strictObject({
    t: z.literal('text'),
    text: z.string().min(1).max(MAX_MEDIA_TEXT_CHARS),
  })
  .refine(({ text }) => !textHoldsEscape(text), {
    message: 'the Escape character is never forwarded',
    path: ['text'],
  })
  .refine(({ text }) => !textHoldsControl(text), {
    message: 'control characters other than a tab and a line feed are never forwarded',
    path: ['text'],
  });

/** One input a media component forwards to its extension, normalised to the frame. */
export const mediaInputSchema = z.discriminatedUnion('t', [
  pointerSchema,
  wheelSchema,
  keySchema,
  textSchema,
]);

/**
 * What one invocation carries as its `input`: at most `MAX_MEDIA_BATCH_EVENTS` events, in the order
 * they happened. The extension's action takes it as `invocationOf(mediaInputBatchSchema)` and
 * applies its own policy to what it holds.
 */
export const mediaInputBatchSchema = z.array(mediaInputSchema).max(MAX_MEDIA_BATCH_EVENTS);
