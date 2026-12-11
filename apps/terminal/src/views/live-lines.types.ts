import type { LiveParams, LiveSnapshot } from '@sheavly/ui-runtime/live/live.types';

/**
 * What a bound log reads its lines through: the snapshot of a source for the view that owns the
 * log (`owner` is that view's). It only reads, so a drawing never starts or stops a node's output;
 * following is the screen's.
 */
export type LiveLinesReader = (params: LiveParams) => LiveSnapshot;

/** What `LiveLinesProvider` gives the logs below it. */
export type LiveLines = {
  reader: LiveLinesReader;
  /** The most rows of lines a bound log draws, whatever its `tail` says. */
  rows: number;
};
