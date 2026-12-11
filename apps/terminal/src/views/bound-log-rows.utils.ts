import { MAX_LOG_LINE_RUNS } from '@sheavly/protocol/view/component.constants';
import { sgrToRuns } from '@sheavly/protocol/view/sgr.utils';
import type { BoundLog, LiveSnapshot } from '@sheavly/ui-runtime/live/live.types';
import { DEFAULT_LIVE_ANSI } from '@sheavly/ui-runtime/live/live.constants';
import { LIVE_FAILED_NOTE } from '@sheavly/ui-runtime/text/text.constants';
import { inlineWords } from './view-bounds.utils.js';
import type { BoundLogRows } from './views.types.js';
import { LIVE_EMPTY_NOTE, LIVE_UNAVAILABLE_REASONS, LIVE_WAITING_NOTE } from './views.constants.js';

/** The row for a source that gives no lines, or has failed. Idle is the name of the node, as it was before a log was followed. */
function noteOf(params: { log: BoundLog; snapshot: LiveSnapshot }): string | undefined {
  const { log, snapshot } = params;
  const named = `(live log: ${log.source.node}`;

  switch (snapshot.status) {
    case 'idle':
      return `${named})`;
    case 'unavailable':
      return `${named}, ${LIVE_UNAVAILABLE_REASONS[log.source.kind]})`;
    case 'failed':
      return LIVE_FAILED_NOTE;
    case 'live':
      return snapshot.lines.length === 0 ? LIVE_WAITING_NOTE : undefined;
    case 'ended':
      return snapshot.lines.length === 0 ? LIVE_EMPTY_NOTE : undefined;
  }
}

/**
 * The rows of a log bound to a source, from the lines the screen follows: the last `tail` lines,
 * at most `rows`, each through `sgrToRuns` in the log's `ansi` mode (the one rule for what
 * survives of untrusted output) and read as plain words, since a log line draws no style. Only the
 * lines drawn are parsed, so a flood costs no more than the rows it fills.
 */
export function boundLogRows(params: {
  log: BoundLog;
  snapshot: LiveSnapshot;
  rows: number;
}): BoundLogRows {
  const { log, snapshot, rows } = params;
  const mode = log.ansi ?? DEFAULT_LIVE_ANSI;
  const shownCount = Math.min(log.tail ?? rows, rows);
  const shown = snapshot.lines.slice(Math.max(snapshot.lines.length - shownCount, 0));

  return {
    earlier: snapshot.lines.length - shown.length,
    lines: shown.map((text) => inlineWords(sgrToRuns({ text, mode, maxRuns: MAX_LOG_LINE_RUNS }))),
    note: noteOf({ log, snapshot }),
  };
}
