import { Transform, type TransformCallback } from 'node:stream';
import { BodyIdleError, BodyTooLargeError } from '../errors/gateway.errors.js';

/**
 * A pass-through for a request body that counts what goes through. It fails the stream with
 * `BodyTooLargeError` the moment the count passes `maxBytes` (whatever the request declared) and
 * with `BodyIdleError` when `idleMs` goes by without a chunk before the body is complete. It
 * holds no chunk back: what arrives is passed on, so backpressure reaches the browser. Time
 * during which the source is paused (the backend is slow to take the bytes) is not idle time:
 * `sourceIsReady` says whether the source could be sending, and the clock only runs out while it
 * could.
 */
export class BodyLimiter extends Transform {
  readonly #maxBytes: number;
  readonly #idleMs: number;
  readonly #sourceIsReady: () => boolean;
  #received = 0;
  #timer: NodeJS.Timeout | undefined;

  constructor(params: { maxBytes: number; idleMs: number; sourceIsReady: () => boolean }) {
    super();
    this.#maxBytes = params.maxBytes;
    this.#idleMs = params.idleMs;
    this.#sourceIsReady = params.sourceIsReady;
    this.#restartTimer();
  }

  override _transform(chunk: Buffer, _encoding: BufferEncoding, callback: TransformCallback): void {
    this.#received += chunk.length;

    if (this.#received > this.#maxBytes) {
      callback(new BodyTooLargeError('The request body is larger than its route allows'));

      return;
    }

    this.#restartTimer();
    callback(null, chunk);
  }

  override _destroy(error: Error | null, callback: (error: Error | null) => void): void {
    this.#stopTimer();
    callback(error);
  }

  #restartTimer(): void {
    this.#stopTimer();
    // Not kept alive by this timer alone: a stalled body must not hold the process open.
    this.#timer = setTimeout(() => {
      if (this.#sourceIsReady()) {
        this.destroy(new BodyIdleError('The request body stopped arriving'));
      } else {
        this.#restartTimer();
      }
    }, this.#idleMs).unref();
  }

  #stopTimer(): void {
    if (this.#timer !== undefined) clearTimeout(this.#timer);

    this.#timer = undefined;
  }
}
