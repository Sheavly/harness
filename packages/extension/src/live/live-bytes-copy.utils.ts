import { MAX_LIVE_FRAME_BYTES } from '@sheavly/protocol/live/live.constants';
import { ExtensionLiveError } from '../errors/live.errors.js';
import type { LiveProblem } from './live.types.js';

/** The `%TypedArray%` intrinsic: the one prototype whose getters answer from a view's own slots, whatever a subclass says. */
const TYPED_ARRAY_PROTOTYPE: object = Object.getPrototypeOf(Uint8Array.prototype) as object;

/**
 * A getter of a built-in prototype, taken once when this module loads (before any extension code
 * runs) and called with `.call(value)`. It reads the internal slot of `value` and throws for
 * anything that has none, so a subclass that overrides `byteLength`, a proxy and a look-alike
 * object are not asked: they cannot answer one thing to the check and another to the copy.
 */
function intrinsicGetter(params: { owner: object; key: PropertyKey }): (this: unknown) => unknown {
  const descriptor = Object.getOwnPropertyDescriptor(params.owner, params.key);
  // Read by name, as a value: it is called with `.call(receiver)`, never as a method of `descriptor`.
  const getter: unknown = descriptor === undefined ? undefined : Reflect.get(descriptor, 'get');

  if (typeof getter !== 'function') throw new TypeError('A built-in getter is missing');

  return getter as (this: unknown) => unknown;
}

const TYPED_ARRAY_NAME = intrinsicGetter({
  owner: TYPED_ARRAY_PROTOTYPE,
  key: Symbol.toStringTag,
});
const TYPED_ARRAY_BUFFER = intrinsicGetter({ owner: TYPED_ARRAY_PROTOTYPE, key: 'buffer' });
const TYPED_ARRAY_OFFSET = intrinsicGetter({ owner: TYPED_ARRAY_PROTOTYPE, key: 'byteOffset' });
const TYPED_ARRAY_LENGTH = intrinsicGetter({ owner: TYPED_ARRAY_PROTOTYPE, key: 'byteLength' });
/** Throws for a `SharedArrayBuffer` (and anything that is no `ArrayBuffer`): its bytes may change under a reader. */
const ARRAY_BUFFER_LENGTH = intrinsicGetter({ owner: ArrayBuffer.prototype, key: 'byteLength' });

/** The slots of a `Uint8Array` as the engine holds them, or `undefined` for anything else. */
function slotsOf(
  value: unknown,
): { buffer: ArrayBuffer; byteOffset: number; byteLength: number } | undefined {
  try {
    if (TYPED_ARRAY_NAME.call(value) !== 'Uint8Array') return undefined;

    const buffer = TYPED_ARRAY_BUFFER.call(value);
    const byteOffset = TYPED_ARRAY_OFFSET.call(value);
    const byteLength = TYPED_ARRAY_LENGTH.call(value);

    // Throws unless `buffer` is an `ArrayBuffer` of any realm: not for a `SharedArrayBuffer`.
    ARRAY_BUFFER_LENGTH.call(buffer);

    if (
      typeof buffer !== 'object' ||
      buffer === null ||
      typeof byteOffset !== 'number' ||
      typeof byteLength !== 'number'
    ) {
      return undefined;
    }

    return { buffer: buffer as ArrayBuffer, byteOffset, byteLength };
  } catch (caughtError) {
    // The built-in getters throw a `TypeError` for a receiver that is not what they read (a proxy,
    // a plain object, a view of a `SharedArrayBuffer`): that is the answer "no", not a failure.
    if (caughtError instanceof TypeError) return undefined;

    throw caughtError;
  }
}

/**
 * The bytes of what an author passed, read ONCE into a fresh `Uint8Array` the host owns, or the
 * problem with them. Everything after this looks at the copy and its own length, never at the
 * author's object, which may be a subclass with a getter that lies, a view that changes under the
 * reader (`SharedArrayBuffer`), a proxy or a value the author mutates after `push` returns. Only a
 * real `Uint8Array` over an `ArrayBuffer` (of any realm, a `Buffer` included) passes, and only its
 * own bytes (a view into a bigger buffer is its window). A length over the frame cap is refused
 * before anything is allocated for it. Throws an `ExtensionLiveError` (`unreadable`) when the
 * buffer cannot be read (detached or resized under the read).
 */
export function copiedFrameBytes(params: {
  value: unknown;
  extension: string;
}): Uint8Array | LiveProblem {
  const slots = slotsOf(params.value);

  if (slots === undefined) return 'not_bytes';

  if (slots.byteLength > MAX_LIVE_FRAME_BYTES) return 'too_large';

  try {
    const copy = new Uint8Array(slots.byteLength);

    copy.set(new Uint8Array(slots.buffer, slots.byteOffset, slots.byteLength));

    return copy;
  } catch (caughtError) {
    throw new ExtensionLiveError({
      extension: params.extension,
      failure: 'invalid-frame',
      problem: 'unreadable',
      cause: caughtError,
    });
  }
}
