import type { ViewRecord, ViewsChannelEntry } from '@sheavly/protocol/views/views.types';

/**
 * One view of a conversation as the first pass left it: its last state (the one before its
 * removal, when it was removed) and how many times it changed after it was first put.
 */
export type PlannedView = { record: ViewRecord; updates: number };

/**
 * What the first pass over the views channel found. `drawAt` holds each view to draw by the place
 * of its first `view_put` (`placeOf`: the entry's cursor and the view's identity). `notDrawn` counts the views left out for
 * `MAX_REPLAY_VIEWS`, `refused` the entries the fold would not apply, and `truncated` says the
 * channel held more than `MAX_REPLAY_VIEW_ENTRIES` entries and the rest was not read.
 */
export type ViewsPlan = {
  drawAt: ReadonlyMap<string, PlannedView>;
  notDrawn: number;
  refused: number;
  truncated: boolean;
};

/** What a replay says once it has drawn every entry: on its output, and on `warn`. */
export type ViewsEnding = { write: string; warn: string };

/**
 * What the replay asks to draw the views it meets: the text to write for an entry of the views
 * channel (`''` for none), and what to say once every entry is drawn.
 */
export type ViewsDrawer = {
  draw: (entry: ViewsChannelEntry) => string;
  finish: () => ViewsEnding;
};
