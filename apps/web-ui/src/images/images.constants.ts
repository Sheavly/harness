import type { ImageFormat, ImageRefusal } from './images.types.js';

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

/** What the state line says while an image is on its way. */
export const LOADING_WORDS = 'loading';
