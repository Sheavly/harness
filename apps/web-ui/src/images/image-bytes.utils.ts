const decoder = new TextDecoder();

/** A view over exactly the bytes of `bytes`, which may be a part of a bigger buffer. */
export const viewOf = (bytes: Uint8Array): DataView =>
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

/** The four bytes at `at` as letters: the name of a chunk. */
export const nameAt = (params: { bytes: Uint8Array; at: number }): string =>
  decoder.decode(params.bytes.subarray(params.at, params.at + 4));
