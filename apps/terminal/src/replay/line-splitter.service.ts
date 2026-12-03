import { MAX_CHANNEL_LINE_CHARS } from './replay.constants.js';
import type { FileLine } from './replay.types.js';

/**
 * Cuts text that arrives in pieces into lines. Each piece is searched for a newline once, so a
 * line of any length costs the length it has, and a line longer than `maxChars` is not kept: its
 * rest is dropped as it arrives and it comes out as one line with `tooLong`, so memory is bounded
 * by `maxChars` whatever the file holds.
 */
export class LineSplitter {
  readonly #maxChars: number;
  #pending = '';
  #skipping = false;
  #number = 0;

  constructor(maxChars: number = MAX_CHANNEL_LINE_CHARS) {
    this.#maxChars = maxChars;
  }

  /** The lines that `piece` ends, in order; what follows the last newline waits for the next piece. */
  *push(piece: string): Generator<FileLine> {
    let start = 0;

    for (let end = piece.indexOf('\n'); end !== -1; end = piece.indexOf('\n', start)) {
      yield this.#ended(piece.slice(start, end));
      start = end + 1;
    }

    this.#keep(piece.slice(start));
  }

  /**
   * The last line when no newline ended it (a write a crash cut off), or none. It is a line with
   * `terminated: false`; a skipped one is `tooLong` with no text.
   */
  finish(): FileLine | undefined {
    if (!this.#skipping && this.#pending === '') return undefined;

    return {
      number: this.#number + 1,
      text: this.#skipping ? '' : this.#pending,
      terminated: false,
      tooLong: this.#skipping,
    };
  }

  #ended(rest: string): FileLine {
    this.#number += 1;

    const tooLong = this.#skipping || this.#pending.length + rest.length > this.#maxChars;
    const text = tooLong ? '' : this.#pending + rest;

    this.#pending = '';
    this.#skipping = false;

    return { number: this.#number, text, terminated: true, tooLong };
  }

  #keep(rest: string): void {
    if (this.#skipping) return;

    if (this.#pending.length + rest.length > this.#maxChars) {
      this.#skipping = true;
      this.#pending = '';

      return;
    }

    this.#pending += rest;
  }
}
