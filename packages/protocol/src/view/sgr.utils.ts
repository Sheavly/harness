import { MAX_LOG_LINE_RUNS } from './component.constants.js';
import { segmentsToRuns } from './sgr-runs.utils.js';
import { scanLine } from './sgr-scan.utils.js';
import type { SgrMode } from './sgr.types.js';
import type { ViewRun } from './view.types.js';

/**
 * The normative escape rule (spec §6.1) for ONE decoded line: styled runs from text that may hold
 * terminal escapes. Callers split lines first. Never throws; time is linear in the input.
 *
 * 1. `ESC [ params m` is an SGR: interpreted in `sgr` mode, removed in `strip` mode.
 * 2. Every other escape sequence is removed.
 * 3. C0 controls but TAB, DEL and C1 controls are removed; `\r` keeps what follows the last one.
 * 4. SGR parameters map to tone, strong and em; all others change nothing.
 * 5. Removed from the text: every format character (category Cf: bidi controls, zero-width,
 *    soft hyphen, invisible operators, tag characters, annotation anchors) except U+200C and U+200D
 *    (kept for emoji and scripts); U+2028, U+2029, U+034F; the Hangul fillers U+115F, U+1160,
 *    U+3164, U+FFA0; the variation selectors U+E0100-U+E01EF. U+FE0F stays. A lone surrogate
 *    becomes U+FFFD.
 * 6. The visible text is cut at 4,000 units with a `…`; runs are merged and split at the wire cap
 *    of one run, and runs past `maxRuns` are merged into the last ones (in the last run's tone).
 *
 * `maxRuns` is the run cap of the field the result is written into (default
 * `MAX_LOG_LINE_RUNS`; `MAX_INLINE_RUNS` for an inline text) and should be at least 2.
 */
export function sgrToRuns(params: { text: string; mode: SgrMode; maxRuns?: number }): ViewRun[] {
  const { maxRuns = MAX_LOG_LINE_RUNS } = params;

  return segmentsToRuns({ segments: scanLine(params), maxRuns });
}
