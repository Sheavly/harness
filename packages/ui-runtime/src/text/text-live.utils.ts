import { MAX_LOG_LINE_RUNS } from '@sheavly/protocol/view/component.constants';
import { sgrToRuns } from '@sheavly/protocol/view/sgr.utils';
import type { ViewComponent, ViewComponentOf } from '@sheavly/protocol/view/view.types';
import { withChildrenHeld } from '../live/held-children.utils.js';
import { DEFAULT_LIVE_ANSI } from '../live/live.constants.js';
import type { LiveReader, LiveSnapshot } from '../live/live.types.js';
import { LIVE_FAILED_NOTE } from './text.constants.js';

type LogComponent = ViewComponentOf<'log'>;

/**
 * An inline log that holds a followed source's lines: each raw line goes through `sgrToRuns` in
 * the log's `ansi` mode (the one rule for untrusted output), so nothing but the styles survives,
 * and then through the canonical text like any inline log. A failed source adds a plain note.
 */
function inlineLogOf(params: { log: LogComponent; snapshot: LiveSnapshot }): LogComponent {
  const { log, snapshot } = params;
  const mode = log.ansi ?? DEFAULT_LIVE_ANSI;
  const lines = snapshot.lines.map((text) => ({
    text: sgrToRuns({ text, mode, maxRuns: MAX_LOG_LINE_RUNS }),
  }));
  const note = snapshot.status === 'failed' ? [{ text: [{ text: LIVE_FAILED_NOTE }] }] : [];
  const { source: _source, ansi: _ansi, ...rest } = log;

  return { ...rest, lines: [...lines, ...note] };
}

function liveLogOf(params: { log: LogComponent; live: LiveReader }): LogComponent {
  const { log, live } = params;

  if (!log.source) return log;

  const snapshot = live.snapshot({ source: log.source, ...(log.tail && { tail: log.tail }) });
  const drawn =
    snapshot.status === 'failed' || (snapshot.status !== 'idle' && snapshot.lines.length > 0);

  return drawn ? inlineLogOf({ log, snapshot }) : log;
}

/**
 * The component with every bound log it holds replaced by an inline log of the lines the reader has
 * for its source, so the protocol's `viewText` draws them as it draws any log. A log with no lines
 * yet, an idle or unavailable source and a tree with no bound log are returned as they were (the
 * same object when nothing changed). It looks where `childrenHeld` says a log can stand. Without a
 * reader nothing is replaced.
 */
export function withLiveLogs(params: {
  component: ViewComponent;
  live: LiveReader | undefined;
}): ViewComponent {
  const { component, live } = params;

  if (!live) return component;

  if (component.type === 'log') return liveLogOf({ log: component, live });

  return withChildrenHeld({
    component,
    map: (child) => withLiveLogs({ component: child, live }),
  });
}
