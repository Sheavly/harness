import { createContext, useContext, type ReactNode } from 'react';
import { ViewOwnerContext } from '@sheavly/ui-react/live/view-owner.helper';
import type { LiveSource, LiveSnapshot } from '@sheavly/ui-runtime/live/live.types';
import type { LiveLines } from './live-lines.types.js';

const LinesContext = createContext<LiveLines | undefined>(undefined);

/**
 * Gives the bound logs below it the lines to draw: `lines.reader` reads what the screen follows,
 * and `lines.rows` is the most rows of them a log draws. Without it, a bound log is drawn as the
 * name of its node.
 */
export function LiveLinesProvider(props: { lines: LiveLines; children?: ReactNode }) {
  return <LinesContext.Provider value={props.lines}>{props.children}</LinesContext.Provider>;
}

/**
 * The lines of `source` for the view being drawn, with the most rows to draw of them. Undefined
 * when nothing below gives lines (no provider, or drawn outside a view's frame, which has no owner
 * to follow for): the log is then drawn as before, and never reads another owner's lines.
 */
export function useLiveLines(params: {
  source: LiveSource;
  tail?: number;
}): { snapshot: LiveSnapshot; rows: number } | undefined {
  const lines = useContext(LinesContext);
  const owner = useContext(ViewOwnerContext);

  if (lines === undefined || owner === undefined) return undefined;

  const { source, tail } = params;

  return {
    snapshot: lines.reader({ source, owner, ...(tail !== undefined && { tail }) }),
    rows: lines.rows,
  };
}
