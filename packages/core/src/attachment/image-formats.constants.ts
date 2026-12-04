/** How an image file starts, per format: what tells one format from another. */
export const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
export const PNG_HEADER_CHUNK = 'IHDR';
/** The header chunk of a PNG always holds 13 bytes. */
export const PNG_HEADER_LENGTH = 13;
/** A JPEG frame segment holds at least its length, the precision, both sizes and a component count. */
export const JPEG_MIN_FRAME_LENGTH = 8;
export const GIF_SIGNATURES = ['GIF87a', 'GIF89a'];
export const JPEG_SIGNATURE = [0xff, 0xd8];
export const WEBP_RIFF = 'RIFF';
export const WEBP_FORM = 'WEBP';
export const WEBP_LOSSY_CHUNK = 'VP8 ';
export const WEBP_LOSSLESS_CHUNK = 'VP8L';
export const WEBP_EXTENDED_CHUNK = 'VP8X';

/** The marker byte that starts every JPEG segment, and the ones the walk must tell apart. */
export const JPEG_MARKER_PREFIX = 0xff;
/** The markers that carry the frame's size: every start-of-frame marker, but not the table ones. */
export const JPEG_FRAME_MARKERS = [
  0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf,
];
/** The markers that stand alone, with no length after them. */
export const JPEG_BARE_MARKERS = [0x01, 0xd0, 0xd1, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8];
export const JPEG_END_MARKER = 0xd9;
/** The marker that starts the entropy-coded data: no frame came before it, so there is no size. */
export const JPEG_SCAN_MARKER = 0xda;

/** WebP's lossy frame starts with these three bytes, and keeps 14 bits for each dimension. */
export const WEBP_LOSSY_START_CODE = [0x9d, 0x01, 0x2a];
export const WEBP_LOSSY_DIMENSION_MASK = 0x3fff;
/** WebP's lossless header starts with this byte and packs both dimensions, 14 bits each. */
export const WEBP_LOSSLESS_SIGNATURE = 0x2f;
export const WEBP_LOSSLESS_DIMENSION_MASK = 0x3fff;
export const WEBP_LOSSLESS_HEIGHT_SHIFT = 14;
