import type { PdfOutcome } from './pdf.types.js';

/**
 * What a parse concluded, by the SHA-256 of the file's bytes (never its name), so a PDF that stays
 * in a conversation is parsed once and not on every model call. Least recently used goes first,
 * and it holds at most `maxEntries` results and `maxChars` characters of text in all; a result
 * larger than the whole budget is not kept. A failure is kept too, so a file that cannot be read
 * does not cost a parse (or a deadline) on every call.
 */
export class PdfTextCache {
  readonly #entries = new Map<string, PdfOutcome>();
  readonly #maxEntries: number;
  readonly #maxChars: number;
  #chars = 0;

  constructor(params: { maxEntries: number; maxChars: number }) {
    this.#maxEntries = params.maxEntries;
    this.#maxChars = params.maxChars;
  }

  /** How many characters of text the cache holds. */
  get chars(): number {
    return this.#chars;
  }

  /** How many results the cache holds. */
  get size(): number {
    return this.#entries.size;
  }

  /** The kept result for `key`, which becomes the most recently used. */
  get(key: string): PdfOutcome | undefined {
    const outcome = this.#entries.get(key);

    if (outcome === undefined) return undefined;

    this.#entries.delete(key);
    this.#entries.set(key, outcome);

    return outcome;
  }

  /** Keeps `outcome` for `key`, dropping the least recently used until the bounds hold. */
  set(params: { key: string; outcome: PdfOutcome }): void {
    const { key, outcome } = params;
    const chars = 'text' in outcome ? outcome.text.length : 0;

    if (chars > this.#maxChars) return;

    this.#forget(key);
    this.#entries.set(key, outcome);
    this.#chars += chars;

    for (const oldest of this.#entries.keys()) {
      if (this.#entries.size <= this.#maxEntries && this.#chars <= this.#maxChars) break;

      this.#forget(oldest);
    }
  }

  #forget(key: string): void {
    const outcome = this.#entries.get(key);

    if (outcome === undefined) return;

    this.#entries.delete(key);
    this.#chars -= 'text' in outcome ? outcome.text.length : 0;
  }
}
