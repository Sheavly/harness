/**
 * How much each part of the status line matters, 1 first. When the line is wider than the screen,
 * the parts with the largest numbers go first, whole, never cut through a word. `must` (1) is never
 * dropped while any room is left: what the agent is doing, and a permission mode that asks about
 * nothing (a safety signal). When even those do not fit they shrink, in this order: the state word
 * to its icon, then `mode: allow all` to `allow all`, then the state goes and `allow all` stands
 * alone, then it becomes `ALLOW_ALL_SHORT`, and at the narrowest width what is left is cut with `…`.
 * Next come, in this order, how long, the stop hint, the step that runs (a long step name never
 * pushes the hint out), the model, the context fill, the permission mode (when it asks), the cost
 * with the cache figure, the effort, what runs in the background and the branch. The line shows
 * them in this order, so the hint reads before the step, and stops at the first one that does not
 * fit, so a lower item never shows while a higher one is missing. What an extension's views say
 * ranks below all of that: first the flash of a notification, then the segments of the status
 * views, after the branch. They are the first to go and never take a harness segment's room:
 * `fitStatus` fits the harness's own segments as it would without views and only then gives
 * these what is left, each whole or cut to it, with no marker when they are the only ones left out.
 */
export const STATUS_PRIORITY = {
  must: 1,
  elapsed: 2,
  stopHint: 3,
  runningTool: 4,
  model: 5,
  context: 6,
  mode: 7,
  cost: 8,
  effort: 9,
  background: 10,
  branch: 11,
  flash: 12,
  view: 13,
} as const;

/** Between two parts of the status line. */
export const STATUS_LINE_SEPARATOR = ' · ';

/**
 * What `mode: allow all` shrinks to on a screen too narrow for the words: the shortest form that
 * still reads as "everything is allowed" and, in red, cannot be mistaken for another mode (none
 * is written in capitals with a bang).
 */
export const ALLOW_ALL_SHORT = 'ALL!';

/** At the end of a status line that left parts out, after a space: it says something was dropped. */
export const STATUS_DROPPED = '…';
