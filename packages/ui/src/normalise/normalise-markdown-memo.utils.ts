import {
  MARKDOWN_MEMO_ENTRY_BYTES,
  MARKDOWN_MEMO_KEY_CHARS,
  MARKDOWN_MEMO_SIZE,
} from './normalise-markdown.constants.js';
import type { MarkdownExpansion, MarkdownMemo } from './normalise-markdown.types.js';

/** One kept expansion and the bytes it holds: its JSON and its key (two bytes a character). */
type Kept = { expansion: MarkdownExpansion; bytes: number };

/** The serialized size of an expansion: what the memo's bound is measured in. */
function jsonBytesOf(expansion: MarkdownExpansion): number {
  return expansion.ok ? JSON.stringify(expansion.children).length : expansion.code.length;
}

/**
 * A memo of at most `capacity` expansions, least recently used out first. The key is the source
 * itself with the place it stands, not a hash of it: this runs in a browser as well as in Node,
 * where no hashing API is common to both, and the `Map` hashes the text on its own, so a hit
 * costs a hash and never a parse and two sources never share an entry (no collision to reason
 * about). What it keeps is bounded by construction: an entry holds at most
 * `MARKDOWN_MEMO_ENTRY_BYTES` of JSON and a key of at most `MARKDOWN_MEMO_KEY_CHARS` characters
 * counted as two bytes each (one that is over either is made and returned, never kept), so the
 * memo is at most `capacity` times 48 KiB of components and 40 KB of keys, about 5.5 MiB, whatever
 * it is given (`stats().bytes` is the total). A hit is a copy of what was kept.
 */
export function createMarkdownMemo(capacity: number = MARKDOWN_MEMO_SIZE): MarkdownMemo {
  const entries = new Map<string, Kept>();
  let hits = 0;
  let misses = 0;
  let total = 0;

  return {
    expand({ source, idPrefix, make }) {
      // `idPrefix` is made of `md`, digits and `-`: the first `:` ends it, so no two places
      // and sources make one key.
      const key = `${idPrefix}:${source}`;
      const kept = entries.get(key);

      if (kept !== undefined) {
        hits += 1;
        // Re-inserted last: a Map iterates in insertion order, so the first key is the oldest use.
        entries.delete(key);
        entries.set(key, kept);

        return structuredClone(kept.expansion);
      }

      misses += 1;

      const made = make();
      const json = jsonBytesOf(made);

      if (json > MARKDOWN_MEMO_ENTRY_BYTES || key.length > MARKDOWN_MEMO_KEY_CHARS) return made;

      const bytes = json + 2 * key.length;

      entries.set(key, { expansion: structuredClone(made), bytes });
      total += bytes;

      const oldest = entries.entries().next();

      if (entries.size > capacity && !oldest.done) {
        entries.delete(oldest.value[0]);
        total -= oldest.value[1].bytes;
      }

      return made;
    },
    stats: () => ({ hits, misses, size: entries.size, bytes: total }),
  };
}

/** The memo `normaliseView` uses unless a host gives its own (one per extension, for instance). */
export const sharedMarkdownMemo: MarkdownMemo = createMarkdownMemo();
