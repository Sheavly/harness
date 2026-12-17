import { IMAGE_FORMATS, MAX_IMAGE_BYTES } from './images.constants.js';
import type { ByteRun, CheckedImage, ImageFormat } from './images.types.js';

/** The media type without its parameters, in lower case: `IMAGE/PNG; charset=x` is `image/png`. */
function essenceOf(mediaType: string): string {
  return (mediaType.split(';')[0] ?? '').trim().toLowerCase();
}

function runMatches(params: { bytes: Uint8Array; run: ByteRun }): boolean {
  const { bytes, run } = params;

  return run.bytes.every((byte, index) => bytes[run.offset + index] === byte);
}

/** The format whose bytes the file begins with, if it is one of the few the page shows. */
function formatOfBytes(bytes: Uint8Array): ImageFormat | undefined {
  return IMAGE_FORMATS.find((format) =>
    format.signatures.some((runs) => runs.every((run) => runMatches({ bytes, run }))),
  );
}

/** Whether a value is a real `Uint8Array`, also one made in another realm (an iframe, a worker, a test's DOM). */
function isUint8Array(value: unknown): value is Uint8Array {
  return (
    ArrayBuffer.isView(value) && Object.prototype.toString.call(value) === '[object Uint8Array]'
  );
}

/** Whether the bytes sit in memory another thread may change under the page's feet. */
function isShared(bytes: Uint8Array): boolean {
  return typeof SharedArrayBuffer !== 'undefined' && bytes.buffer instanceof SharedArrayBuffer;
}

/**
 * What a loader answered, as a file of the page's own: the bytes are copied at once, so nothing the
 * loader does afterwards can change what is checked or what the blob holds. Anything that is not a
 * `Uint8Array` in memory of its own and a media type string (null, a string, an array-like, no
 * Content-Type) is nothing. A getter that throws throws here: the caller settles it as `failed`.
 */
function copyOfAnswer(
  answer: unknown,
): { bytes: Uint8Array<ArrayBuffer>; mediaType: string } | undefined {
  if (typeof answer !== 'object' || answer === null) return undefined;

  const bytes: unknown = Reflect.get(answer, 'bytes');
  const mediaType: unknown = Reflect.get(answer, 'mediaType');

  if (!isUint8Array(bytes) || typeof mediaType !== 'string') return undefined;

  if (isShared(bytes)) return undefined;

  return { bytes: new Uint8Array(bytes), mediaType };
}

/**
 * Judges what a loader answered before any picture is made of it. The answer is copied first and
 * everything is judged on the copy: the media type the server said must be PNG, JPEG, GIF or WebP,
 * the bytes must begin the way that type does, and the file must be not empty and at most
 * `MAX_IMAGE_BYTES`; anything else (SVG, HTML, a type that lies, bytes of another type, an answer
 * that is no file at all, which is `failed`) is refused. The blob is made from that same copy with
 * the type the page found in the bytes, so the type on it is the page's own and never the server's.
 * It throws only for an answer whose own getter throws.
 */
export function checkImage(answer: unknown): CheckedImage {
  const copy = copyOfAnswer(answer);

  if (copy === undefined) return { kind: 'refused', reason: 'failed' };

  const { bytes, mediaType } = copy;

  if (bytes.byteLength > MAX_IMAGE_BYTES) return { kind: 'refused', reason: 'too_big' };

  if (bytes.byteLength === 0) return { kind: 'refused', reason: 'empty' };

  const said = essenceOf(mediaType);

  if (!IMAGE_FORMATS.some((format) => format.mediaType === said)) {
    return { kind: 'refused', reason: 'unsupported_type' };
  }

  const found = formatOfBytes(bytes);

  if (found?.mediaType !== said) return { kind: 'refused', reason: 'type_mismatch' };

  return { kind: 'ready', blob: new Blob([bytes], { type: found.mediaType }) };
}
