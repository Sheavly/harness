/**
 * How many times the fold may refuse an entry in a way that asks for the snapshot (`out_of_order`,
 * `unknown_view`) within `VIEWS_RESYNC_WINDOW_MS` before the watch fails: a server whose snapshot
 * and entries never agree would otherwise be asked for the snapshot for ever, each ask costing a
 * full snapshot put on the wire and parsed (about 11 to 12.6 MB for a legal snapshot, see
 * `watchViews`). Whatever the views do in between does not reset it. It does not count
 * `cursor_out_of_range` or a caller's `resync()`.
 */
export const MAX_VIEWS_RESYNCS = 5;

/** The sliding window, in ms, over which `MAX_VIEWS_RESYNCS` refusals are counted. */
export const VIEWS_RESYNC_WINDOW_MS = 60_000;
