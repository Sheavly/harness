/**
 * How far apart (milliseconds) the end times two restores stamp on a sub-agent they close as lost
 * may be and still read as one: the two run one after the other.
 */
export const RESTORE_END_TOLERANCE_MS = 5_000;

/** What the tool prints when it is called with the wrong arguments. */
export const COMPARE_USAGE =
  'Usage: compare-restores <copy of a workspace folder> <conversation id>';
