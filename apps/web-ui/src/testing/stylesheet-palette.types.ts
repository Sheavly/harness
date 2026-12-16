/** One tone as the stylesheet sets it: the text colour, and the tint it sits on in a block. */
export type TonePair = { foreground: string; background: string };

/**
 * The colours of one colour scheme of the stylesheet: the page's own, each tone's, and the two
 * colours the page draws text in outside a tone: secondary text (`muted`, a code line's number)
 * and a link (`focus`, which is also the ring).
 */
export type SchemeColours = {
  page: TonePair;
  tones: Record<string, TonePair>;
  muted: string;
  focus: string;
};
