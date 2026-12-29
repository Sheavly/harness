import type { FrameRefusal, ImageFormat, ImageRefusal } from './images.types.js';

/** The most bytes of an image the page turns into a picture: eight MiB, a body past it is refused unread. */
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

/**
 * The only image types the page shows, each with the bytes its file begins with, and the type the
 * page gives the blob it makes, which is this one and never the one the server said. A signature
 * is the bytes found at an offset: PNG and JPEG and GIF at the start, WebP as `RIFF`, four bytes
 * of size and then `WEBP`. SVG is not here on purpose: an SVG is a document, and a picture the page
 * did not make is never drawn from one.
 */
export const IMAGE_FORMATS: readonly ImageFormat[] = [
  {
    mediaType: 'image/png',
    signatures: [[{ offset: 0, bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] }]],
  },
  {
    mediaType: 'image/jpeg',
    signatures: [[{ offset: 0, bytes: [0xff, 0xd8, 0xff] }]],
  },
  {
    mediaType: 'image/gif',
    signatures: [
      [{ offset: 0, bytes: [0x47, 0x49, 0x46, 0x38, 0x37, 0x61] }],
      [{ offset: 0, bytes: [0x47, 0x49, 0x46, 0x38, 0x39, 0x61] }],
    ],
  },
  {
    mediaType: 'image/webp',
    signatures: [
      [
        { offset: 0, bytes: [0x52, 0x49, 0x46, 0x46] },
        { offset: 8, bytes: [0x57, 0x45, 0x42, 0x50] },
      ],
    ],
  },
];

/** What the state line says for an image the page does not show, in the page's own words, never the server's. */
export const REFUSAL_WORDS: Record<ImageRefusal, string> = {
  too_big: 'too large to show',
  empty: 'empty',
  unsupported_type: 'not a type of image the page shows',
  type_mismatch: 'does not match the type it says it is',
  failed: 'could not be loaded',
  unavailable: 'cannot be loaded here',
};

/**
 * The most pixels a live frame may hold, by the size its own header says (4096 by 4096): a small
 * file can claim a picture of billions, and a decoder allocates what the header says.
 */
export const MAX_FRAME_PIXELS = 4096 * 4096;

/** The chunks only an animated PNG has: its control (`acTL`), a frame's control (`fcTL`) and a frame's data (`fdAT`). */
export const PNG_ANIMATION_CHUNKS: readonly string[] = ['acTL', 'fcTL', 'fdAT'];

/** The chunks only an animated WebP has: its parameters (`ANIM`) and a frame (`ANMF`). */
export const WEBP_ANIMATION_CHUNKS: readonly string[] = ['ANIM', 'ANMF'];

/** The bit of an extended WebP's flags that says it is an animation. */
export const WEBP_ANIMATION_FLAG = 0x02;

/** The least time between two pictures the page makes from a stream, in milliseconds: about 30 a second. */
export const FRAME_DRAW_INTERVAL_MS = 33;

/** What the state line says for a live frame the page does not show, beside the words of an image's refusals. */
export const FRAME_REFUSAL_WORDS: Record<FrameRefusal, string> = {
  ...REFUSAL_WORDS,
  too_many_pixels: 'picture too large to show',
  unreadable_size: 'size cannot be read',
  animated: 'animated pictures are not shown',
};

/** What the state line says while an image is on its way. */
export const LOADING_WORDS = 'loading';
