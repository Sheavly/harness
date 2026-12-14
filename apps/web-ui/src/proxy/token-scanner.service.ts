import { Transform, type TransformCallback } from 'node:stream';
import { TokenInResponseError } from '../errors/gateway.errors.js';
import { TOKEN_IN_RESPONSE_MESSAGE } from './proxy.constants.js';

/**
 * A pass-through for the body of a backend answer that looks for the token's exact bytes and fails
 * the stream with `TokenInResponseError` instead of passing them on. Memory is constant: it keeps
 * only the longest end of the stream so far that is the start of the token (never more than the
 * token's length minus one, and usually nothing), and holds back exactly those bytes until the next
 * chunk shows whether they begin the token. A token split over any number of chunks is found, and
 * no byte of a match, not even its first, is written before the match is known.
 *
 * What it finds is the literal token, as an echoed header would put it. It does not find the token
 * encoded (base64, hex, URL escapes), split up or reordered by the backend, or hidden in a
 * compressed body: the proxy asks the backend for no compression, but a backend may ignore that.
 */
export class TokenScanner extends Transform {
  readonly #token: Buffer;
  /** The held-back bytes: always a view of the start of the token, so it is never a copy. */
  #held: Buffer;

  constructor(params: { token: Buffer }) {
    super();
    this.#token = params.token;
    this.#held = params.token.subarray(0, 0);
  }

  override _transform(chunk: Buffer, _encoding: BufferEncoding, callback: TransformCallback): void {
    const reach = this.#token.length - 1;

    // A match that starts in the held bytes ends within `reach` bytes of this chunk's start.
    const spanning =
      this.#held.length > 0 ? Buffer.concat([this.#held, chunk.subarray(0, reach)]) : this.#held;

    if (spanning.includes(this.#token) || chunk.includes(this.#token)) {
      callback(new TokenInResponseError(TOKEN_IN_RESPONSE_MESSAGE));

      return;
    }

    const longChunk = chunk.length >= reach || this.#held.length === 0;
    const window = longChunk ? chunk : Buffer.concat([this.#held, chunk]);
    const keep = this.#longestTokenStart(window);

    // With a long chunk the new held bytes lie wholly inside it, so the old ones are released first.
    if (longChunk && this.#held.length > 0) this.push(this.#held);

    if (window.length > keep) this.push(window.subarray(0, window.length - keep));

    this.#held = this.#token.subarray(0, keep);
    callback();
  }

  override _flush(callback: TransformCallback): void {
    // What is still held is a proper start of the token, never the whole of it.
    if (this.#held.length > 0) this.push(this.#held);

    callback();
  }

  /** The length of the longest end of `window` that is a proper start of the token (0 if none). */
  #longestTokenStart(window: Buffer): number {
    const longest = Math.min(this.#token.length - 1, window.length);

    for (let length = longest; length > 0; length -= 1) {
      if (this.#token.compare(window, window.length - length, window.length, 0, length) === 0) {
        return length;
      }
    }

    return 0;
  }
}
