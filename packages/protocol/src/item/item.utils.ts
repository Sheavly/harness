import { HIGH_SURROGATES, LOW_SURROGATES } from './item.constants.js';

/**
 * `text` cut to at most `max` UTF-16 code units, one unit earlier when the cut would fall inside a
 * surrogate pair, so the result never ends with half of one that `text` holds whole. What an item's
 * header is cut to (a name, a description) is cut this way, as is a message's text at its bound.
 */
export function cutAtCodePoint(params: { text: string; max: number }): string {
  const { text, max } = params;

  if (text.length <= max) return text;

  const before = text.charCodeAt(max - 1);
  const after = text.charCodeAt(max);
  const inPair =
    before >= HIGH_SURROGATES.first &&
    before <= HIGH_SURROGATES.last &&
    after >= LOW_SURROGATES.first &&
    after <= LOW_SURROGATES.last;

  return text.slice(0, inPair ? max - 1 : max);
}
