import type { ViewRun, ViewTone } from './view.types.js';

/** One shared test case: the runs `sgrToRuns` returns for `input` in `mode`. Plain, serialisable data. */
export type SgrFixture = { name: string; input: string; mode: SgrMode; expected: ViewRun[] };

/** `sgr` interprets SGR sequences into styles; `strip` removes them and returns plain text. */
export type SgrMode = 'sgr' | 'strip';

/** The style SGR parameters build up: a run holds the set ones only. */
export type SgrStyle = { tone: ViewTone | null; strong: boolean; em: boolean };

/** Visible text that shares one style. */
export type SgrSegment = { text: string; style: SgrStyle };

/** An escape sequence read at an ESC: where the text goes on, and the SGR parameters it held. */
export type SgrEscape = { next: number; params: string | null };
