import { subtle } from 'node:crypto';

/** The SHA-256 of the bytes, hex: the cache key, computed off the event loop's thread. */
export async function digestOf(bytes: Uint8Array): Promise<string> {
  const { buffer, byteOffset, byteLength } = bytes;
  // A view of the same memory; a shared buffer (never the core's) is copied, as `digest` needs.
  const view =
    buffer instanceof ArrayBuffer
      ? new Uint8Array(buffer, byteOffset, byteLength)
      : Uint8Array.from(bytes);
  const digest = await subtle.digest('SHA-256', view);

  return Buffer.from(digest).toString('hex');
}
