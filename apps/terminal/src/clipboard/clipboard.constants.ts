/**
 * How each image format the chat can send begins: its media type, and the bytes that must be at
 * `offset` for every part of the signature. A clipboard image is named by what its bytes are, never
 * by what a helper says, since only these are sent to a model.
 */
export const IMAGE_SIGNATURES: readonly {
  mediaType: string;
  parts: readonly { offset: number; bytes: readonly number[] }[];
}[] = [
  {
    mediaType: 'image/png',
    parts: [{ offset: 0, bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] }],
  },
  { mediaType: 'image/jpeg', parts: [{ offset: 0, bytes: [0xff, 0xd8, 0xff] }] },
  { mediaType: 'image/gif', parts: [{ offset: 0, bytes: [0x47, 0x49, 0x46, 0x38] }] },
  {
    mediaType: 'image/webp',
    parts: [
      { offset: 0, bytes: [0x52, 0x49, 0x46, 0x46] },
      { offset: 8, bytes: [0x57, 0x45, 0x42, 0x50] },
    ],
  },
];

/** The extension a pasted image is named with, by its media type. */
export const EXTENSIONS_BY_MEDIA_TYPE: Readonly<Record<string, string>> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
};
