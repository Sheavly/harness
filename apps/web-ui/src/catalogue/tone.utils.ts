import { TONES } from '@sheavly/protocol/view/view.constants';
import type { ViewTone } from '@sheavly/protocol/view/view.types';
import { NEUTRAL_TONE, TONE_WORDS } from './catalogue.constants.js';

/** Whether `value` is one of the protocol's tones, which is what the stylesheet has rules for. */
function isTone(value: unknown): value is ViewTone {
  return TONES.some((tone) => tone === value);
}

/**
 * The tone to draw: the one given when it is a tone the stylesheet knows, else `neutral` (spec
 * §9.2). The wire holds only the protocol's tones, so this is the second check, and the value that
 * reaches `data-tone` is always one of seven words and never a string of a view.
 */
export function toneOf(tone: unknown): ViewTone {
  return isTone(tone) ? tone : NEUTRAL_TONE;
}

/** The word that says a tone, for the tones that mean something a reader must not miss; nothing for the rest. */
export function toneWord(tone: ViewTone): string | undefined {
  return Object.entries(TONE_WORDS).find(([name]) => name === tone)?.[1];
}
