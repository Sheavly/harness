import type { ViewInline } from '@sheavly/protocol/view/view.types';
import { MAX_DRAWN_CHARS } from '../links/links.constants.js';
import { CUT_MARK, FRAME_GUTTER_CELLS, MAX_DRAWN_RUNS } from './views.constants.js';

/** The columns a body row has inside the frame: what is left of the screen after the gutter (one at the least). */
export function bodyColumns(columns: number): number {
  return Math.max(columns - FRAME_GUTTER_CELLS, 1);
}

/**
 * At most `max` characters of `text`, cut with `…` and never in the middle of a surrogate pair.
 * It runs before any other work on the text, so what a hostile view sends costs no more than
 * what it may draw.
 */
export function limitChars(params: { text: string; max?: number }): string {
  const { text, max = MAX_DRAWN_CHARS } = params;

  if (text.length <= max) return text;

  const last = text.charCodeAt(max - 1);
  const splitsPair = last >= 0xd800 && last <= 0xdbff;

  return `${text.slice(0, splitsPair ? max - 1 : max)}${CUT_MARK}`;
}

/** Inline text as one string, its runs joined as they are: the words without their style, bounded. */
export function inlineWords(inline: ViewInline): string {
  if (typeof inline === 'string') return limitChars({ text: inline });

  return limitChars({
    text: inline
      .slice(0, MAX_DRAWN_RUNS)
      .map((run) => limitChars({ text: run.text }))
      .join(''),
  });
}
