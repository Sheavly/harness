import type { AttachmentRef } from '@sheavly/protocol/attachment/attachment.types';

/** A file as the loader got it: its bytes and the media type the server said. Nothing here is trusted yet. */
export type LoadedFile = { bytes: Uint8Array; mediaType: string };

/**
 * Fetches the bytes of an attachment of the conversation the page shows. `signal` aborts when the
 * image is no longer wanted (it went off the page, or the attachment changed); an answer that
 * comes after is ignored. It may reject, and the page then says the image could not be loaded,
 * never why. The page checks what it returns: the loader never has to.
 */
export type ImageLoader = (params: {
  attachment: AttachmentRef;
  signal: AbortSignal;
}) => Promise<LoadedFile>;

/** Bytes that must be found at an offset for a file to be of a type. */
export type ByteRun = { offset: number; bytes: readonly number[] };

/** One image type the page shows: its media type, and the ways its file may begin (every run of one way must match). */
export type ImageFormat = { mediaType: string; signatures: readonly (readonly ByteRun[])[] };

/** Why an image is not shown. `failed` and `unavailable` are not about the bytes: no answer came, or the page has no loader. */
export type ImageRefusal =
  'too_big' | 'empty' | 'unsupported_type' | 'type_mismatch' | 'failed' | 'unavailable';

/** What checking a file comes to: a blob of a type the page made, or why not. */
export type CheckedImage =
  { kind: 'ready'; blob: Blob } | { kind: 'refused'; reason: ImageRefusal };

/** The width and height of a picture in pixels, as its own header says. */
export type PictureSize = { width: number; height: number };

/** Why a live frame is not drawn: what an image may be refused for, a size that is too big or unreadable, and an animation. */
export type FrameRefusal = ImageRefusal | 'too_many_pixels' | 'unreadable_size' | 'animated';

/** What checking a live frame comes to: a blob of a type the page made, or why not. */
export type FrameCheck = { kind: 'ready'; blob: Blob } | { kind: 'refused'; reason: FrameRefusal };

/** What the page knows of the live picture of a stream: none yet, one at a `blob:` address it made, or one it refused. */
export type FrameState =
  | { status: 'none' }
  | { status: 'ready'; url: string }
  | { status: 'refused'; reason: FrameRefusal };

/** What the page knows of an image: on its way, ready at a `blob:` address it made, or not shown and why. */
export type ImageState =
  | { status: 'loading' }
  | { status: 'ready'; url: string }
  | { status: 'refused'; reason: ImageRefusal };
