import { MAX_LOG_LINE_RUNS } from '@sheavly/protocol/view/component.constants';
import { sgrToRuns } from '@sheavly/protocol/view/sgr.utils';
import type { ViewComponentOf } from '@sheavly/protocol/view/view.types';
import { DEFAULT_LIVE_ANSI } from '@sheavly/ui-runtime/live/live.constants';
import type { LiveSnapshot } from '@sheavly/ui-runtime/live/live.types';
import { MAX_LOG_LINES_DRAWN } from './catalogue.constants.js';
import type { LogLine } from './catalogue.types.js';

/** The lines of an inline log: runs the host has already made safe, each with the tone it names. */
export function inlineLogLines(log: ViewComponentOf<'log'>): LogLine[] {
  return (log.lines ?? []).map((line) => ({ runs: line.text, tone: line.tone }));
}

/**
 * The newest lines of a followed source that are drawn, and how many older ones are left out.
 * Each line is RAW text from a node, so each goes through `sgrToRuns` in the log's own `ansi` mode
 * (strip unless the view says `sgr`), which keeps the styles and nothing else: no escape, no
 * control or bidi character, no colour a node chose. Only the lines that are drawn are converted,
 * so a source that holds more than the cap costs no work for the lines nobody sees.
 */
export function boundLogLines(params: { log: ViewComponentOf<'log'>; snapshot: LiveSnapshot }): {
  lines: LogLine[];
  hidden: number;
} {
  const { log, snapshot } = params;
  const mode = log.ansi ?? DEFAULT_LIVE_ANSI;
  const hidden = Math.max(0, snapshot.lines.length - MAX_LOG_LINES_DRAWN);
  const lines = snapshot.lines.slice(hidden).map((text) => ({
    runs: sgrToRuns({ text, mode, maxRuns: MAX_LOG_LINE_RUNS }),
    tone: undefined,
  }));

  return { lines, hidden };
}

/** The newest lines up to the cap, and how many older ones are left out. */
export function newestLines(lines: LogLine[]): { lines: LogLine[]; hidden: number } {
  const hidden = Math.max(0, lines.length - MAX_LOG_LINES_DRAWN);

  return { lines: lines.slice(hidden), hidden };
}
