/** The FNV-1a offset basis and prime (32 bits), for a hash that is the same on every run. */
const OFFSET_BASIS = 0x81_1c_9d_c5;
const PRIME = 0x01_00_01_93;

/**
 * A catalogue token for a slot: `v-` and the hash of the slot's key, so the same slot has the same
 * token on every render and no view string is ever in it. A catalogue derives every `id`, `name`
 * and `for` this way (or from a counter), because a view's own string there could clobber
 * `document.location` or `document.body`.
 */
export function tokenOf(parts: readonly string[]): string {
  let hash = OFFSET_BASIS;

  for (const character of parts.join('\u0000')) {
    hash = Math.imul(hash ^ (character.codePointAt(0) ?? 0), PRIME) >>> 0;
  }

  return `v-${hash.toString(16)}`;
}
