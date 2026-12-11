import type { StatusInfo } from '../tui/tui.types.js';

/** How the follow command is written, shown with a wrong command line. */
export const FOLLOW_USAGE = 'Usage: follow <conversation id> <session id>';

/** The signals that end the follower, each with the exit code the shell reports for it (128 + number). */
export const LEAVE_SIGNALS = [
  ['SIGHUP', 129],
  ['SIGINT', 130],
  ['SIGTERM', 143],
] as const;

/** The exit code of a follower left after it lost its feed, so a script can tell it from a clean end. */
export const LOST_FEED_EXIT_CODE = 1;

/** What the status line shows when the followed agent has no model recorded. */
export const NO_MODEL = 'model unknown';

/** What the tests' conversation calls the model its helper runs on: shown instead of its id. */
export const MODEL_NAME = 'Sonnet 5.5';

/** Where the status line starts, before the sub-agent is found: its real state replaces it. */
export const FIRST_STATUS: StatusInfo = {
  state: 'ready',
  model: NO_MODEL,
  mode: 'read-only',
  tasks: 0,
};
