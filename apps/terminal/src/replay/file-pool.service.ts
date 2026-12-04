import { readChunk } from './read-chunk.helper.js';
import { MAX_OPEN_FILES } from './replay.constants.js';
import type { ReadChunk } from './replay.types.js';

/**
 * Reads chunks of files with at most `limit` of them open at once. A read opens the file, reads at
 * its position and closes it, so a channel that is waiting for its turn holds no descriptor: a
 * conversation with more channels than the process may have files open is still read. Reads past
 * the limit wait for one in flight to finish, in the order they asked.
 */
export class FilePool {
  readonly #limit: number;
  readonly #readChunk: ReadChunk;
  readonly #waiting: (() => void)[] = [];
  #active = 0;

  constructor(params: { limit?: number; readChunk?: ReadChunk } = {}) {
    this.#limit = params.limit ?? MAX_OPEN_FILES;
    this.#readChunk = params.readChunk ?? readChunk;
  }

  /**
   * Up to `length` bytes of `file` from `position`, none at its end. Throws what opening or reading
   * the file throws; the file is closed either way.
   */
  async read(params: { file: string; position: number; length: number }): Promise<Buffer> {
    await this.#take();

    try {
      return await this.#readChunk(params);
    } finally {
      this.#give();
    }
  }

  /** Waits for a free place, and holds it. */
  #take(): Promise<void> {
    if (this.#active < this.#limit) {
      this.#active += 1;

      return Promise.resolve();
    }

    return new Promise((resolve) => void this.#waiting.push(resolve));
  }

  /** Hands the place to the read that waited longest, or frees it. */
  #give(): void {
    const next = this.#waiting.shift();

    if (next === undefined) this.#active -= 1;
    else next();
  }
}
