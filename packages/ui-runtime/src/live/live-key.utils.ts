import { MAX_LOG_TAIL } from '@sheavly/protocol/view/component.constants';
import { DEFAULT_LIVE_TAIL } from './live.constants.js';
import type { LiveParams } from './live.types.js';

/** How many lines a bound log keeps: its `tail`, or the default, never past the protocol's cap. */
export function tailLinesOf(params: LiveParams): number {
  const { tail = DEFAULT_LIVE_TAIL } = params;

  if (!Number.isFinite(tail)) return DEFAULT_LIVE_TAIL;

  return Math.max(1, Math.min(Math.trunc(tail), MAX_LOG_TAIL));
}

/**
 * What makes two requests the same following: the source, who owns the view and how many lines
 * it keeps. Two views that agree share one reading of the node.
 */
export function liveKeyOf(params: LiveParams): string {
  const { source, owner } = params;

  return JSON.stringify([
    source.kind,
    source.node,
    source.kind === 'node-entries' ? (source.types ?? null) : null,
    owner.by === 'extension' ? owner.extension : null,
    tailLinesOf(params),
  ]);
}
