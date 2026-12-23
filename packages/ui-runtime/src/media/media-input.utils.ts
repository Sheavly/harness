import { isEscapeKey, textHoldsEscape } from '@sheavly/protocol/view/media-escape.utils';
import { mediaInputSchema } from '@sheavly/protocol/view/media-input.validator';
import { isRecord } from '@sheavly/protocol/view/view-bounds.utils';
import { MAX_INPUT_COPY_DEPTH, MAX_INPUT_COPY_KEYS } from './media.constants.js';
import type { CopiedRecord, ReadInput } from './media.types.js';

/**
 * A plain copy of what a caller handed over, each own property read exactly once: an object
 * becomes a new object of copied values, anything else stays as it is (a primitive, or a function
 * or array a schema will refuse). It throws for an object with too many properties or nested too
 * deep, and for whatever a getter or a proxy throws, so a caller catches it.
 */
function copiedOnce(params: { value: unknown; depth: number }): unknown {
  const { value, depth } = params;

  if (typeof value !== 'object' || value === null) return value;

  if (depth >= MAX_INPUT_COPY_DEPTH) throw new RangeError('input nested too deep');

  const entries = Object.entries(value);

  if (entries.length > MAX_INPUT_COPY_KEYS) throw new RangeError('input has too many properties');

  return Object.fromEntries(
    entries.map(([name, item]) => [name, copiedOnce({ value: item, depth: depth + 1 })]),
  );
}

/**
 * The argument a UI passed to `send` or `capture`, as a plain record read once. `undefined`, a
 * primitive or a copy that throws is `{ ok: false }`, with `thrown` when something threw. What
 * comes back is a copy: it is what is checked and the only thing used after, so a getter that
 * answers differently the second time (or a caller that changes the object after the call) cannot
 * show the check one thing and the use another.
 */
export function copiedRecord(params: unknown): CopiedRecord {
  try {
    const copy = copiedOnce({ value: params, depth: 0 });

    return isRecord(copy) ? { ok: true, record: copy } : { ok: false };
  } catch (caughtError) {
    return { ok: false, thrown: caughtError };
  }
}

/**
 * Whether an event that did not parse says Escape, as far as it can be read: it is only asked to
 * pick a refusal's name and to release the capture, never to let anything through.
 */
function looksLikeEscape(params: { input: unknown; legacyCode: unknown }): boolean {
  const { input, legacyCode } = params;

  if (!isRecord(input)) return false;

  if (input.t === 'text') return textHoldsEscape(input.text);

  if (input.t !== 'key') return false;

  const ctrl = isRecord(input.mods) ? input.mods.ctrl : undefined;

  return isEscapeKey({ key: input.key, code: input.code, legacyCode, ctrl });
}

/**
 * Reads what a UI offers to `send`, as untrusted. The argument is copied once (`copiedRecord`),
 * and everything after reads the copy: a missing argument, a getter that throws and an object that
 * is not a record are `invalid`, with what was thrown. The event is then parsed once against the
 * wire's own schema (positions from 0 to 1 and finite, a bounded key and text, the modifiers all
 * there) and what is returned is that parse, so what was checked is what is used. The schema
 * itself refuses Escape in every spelling; `legacyCode` (a key event's `keyCode`) is the one
 * spelling it cannot see, so a key event whose legacy code is Escape's is Escape too. An event
 * that is Escape is `escape`, apart from the ones that are merely malformed (`invalid`): the
 * caller releases the capture on the first.
 */
export function readInput(params: unknown): ReadInput {
  const copy = copiedRecord(params);

  if (!copy.ok) {
    return {
      ok: false,
      reason: 'invalid',
      ...(copy.thrown !== undefined && { thrown: copy.thrown }),
    };
  }

  const { input, legacyCode } = copy.record;
  const parsed = mediaInputSchema.safeParse(input);

  if (!parsed.success) {
    return { ok: false, reason: looksLikeEscape({ input, legacyCode }) ? 'escape' : 'invalid' };
  }

  if (parsed.data.t === 'key' && isEscapeKey({ legacyCode })) {
    return { ok: false, reason: 'escape' };
  }

  return { ok: true, input: parsed.data };
}
