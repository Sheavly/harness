import {
  COMPACT_AFTER,
  LIVE_LINE_BREAK,
  MAX_LIVE_BUFFER_CHARS,
  MAX_LIVE_CHUNK_BYTES,
  MAX_LIVE_LINE_CHARS,
} from './live.constants.js';
import { appendBounded, lastBytes } from './live-lines.utils.js';

/**
 * The last lines of a stream of bytes. It decodes UTF-8 across chunk boundaries (a character split
 * between two chunks is held until it is complete and decoded once; invalid bytes become U+FFFD),
 * splits on `\n`, and keeps at most `tail` lines and `MAX_LIVE_BUFFER_CHARS` characters, the oldest
 * going first. A line is cut at `MAX_LIVE_LINE_CHARS`, and a chunk past `MAX_LIVE_CHUNK_BYTES`
 * keeps its last bytes, so a flood costs a bounded amount of memory and work per chunk. The text
 * is NOT cleaned here: the lines are raw and only `sgrToRuns` may turn them into something drawn.
 */
export class LiveTail {
  readonly #tail: number;
  readonly #decoder = new TextDecoder('utf-8');
  #lines: string[] = [];
  #head = 0;
  #chars = 0;
  #pending = '';
  #discarding = false;
  #version = 0;

  constructor(params: { tail: number }) {
    this.#tail = params.tail;
  }

  /** Changes each time `lines()` would answer differently. */
  version(): number {
    return this.#version;
  }

  /** How many finished lines are held in memory, which is never more than `tail`. */
  retainedLines(): number {
    return this.#kept();
  }

  /** Reads the next chunk. */
  push(chunk: Uint8Array): void {
    const bytes = lastBytes({ chunk, max: MAX_LIVE_CHUNK_BYTES });

    this.#take(this.#decoder.decode(bytes, { stream: true }));
  }

  /** The stream ended: a character still held becomes U+FFFD, and the last line is as it is. */
  finish(): void {
    this.#take(this.#decoder.decode());
  }

  /** The kept lines, oldest first, the line still being written last when it is not empty. */
  lines(): string[] {
    const complete = this.#lines.slice(this.#head);
    const all = this.#pending === '' ? complete : [...complete, this.#pending];

    return all.length > this.#tail ? all.slice(all.length - this.#tail) : all;
  }

  #take(text: string): void {
    if (text === '') return;

    const parts = text.split(LIVE_LINE_BREAK);

    parts.forEach((part, index) => {
      this.#extend(part);

      if (index < parts.length - 1) this.#endLine();
    });
    this.#version += 1;
  }

  #extend(text: string): void {
    if (this.#discarding) return;

    const { line, full } = appendBounded({ line: this.#pending, text, max: MAX_LIVE_LINE_CHARS });

    this.#pending = line;
    this.#discarding = full;
  }

  #endLine(): void {
    this.#lines.push(this.#pending);
    this.#chars += this.#pending.length;
    this.#pending = '';
    this.#discarding = false;
    this.#dropOldest();
  }

  #dropOldest(): void {
    while (this.#kept() > this.#tail || (this.#chars > MAX_LIVE_BUFFER_CHARS && this.#kept() > 1)) {
      this.#chars -= this.#lines[this.#head]?.length ?? 0;
      this.#head += 1;
    }

    this.#compact();
  }

  #compact(): void {
    if (this.#head < COMPACT_AFTER || this.#head * 2 < this.#lines.length) return;

    this.#lines = this.#lines.slice(this.#head);
    this.#head = 0;
  }

  #kept(): number {
    return this.#lines.length - this.#head;
  }
}
