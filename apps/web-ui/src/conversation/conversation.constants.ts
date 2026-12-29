import type { ViewComponent } from '@sheavly/protocol/view/view.types';
import type { SessionStatus } from './conversation.types.js';

/**
 * How long changes to the transcript are gathered before they are drawn: a reply's text grows by
 * many small deltas, and each delta that drew would present and normalise the whole reply again.
 */
export const FLUSH_DELAY_MS = 50;

/**
 * The most transcript items drawn at once. The runtime holds at most 256 views for a conversation
 * (`MAX_VIEWS_PER_CONVERSATION`), and the transcript shares that with panels, the status and
 * the extensions' own views, so the older items of a long conversation are left out and counted.
 */
export const MAX_TRANSCRIPT_ITEMS = 192;

/** The title of the view of what the user sent: the frame names the harness as owner. */
export const PROMPT_TITLE = 'You';

/** The words of the notices the page raises from the tree channel's own entries. */
export const NOTICE_TEXT = {
  'storage-failed': 'This conversation could not be stored. Nothing more will be kept.',
  'server-restarted': 'The server restarted. Work it left unfinished was ended.',
  'prompt-refused': 'A prompt did not start.',
} as const;

/** The titles of those notices. */
export const NOTICE_TITLE = {
  'storage-failed': 'Not stored',
  'server-restarted': 'Server restarted',
  'prompt-refused': 'Prompt refused',
} as const;

/** The first part of the key of a view the page makes itself. */
export const VIEW_KEY = { prompt: 'prompt', notice: 'notice' } as const;

/** What the page says of itself when a view's own text could not be made a wire view: never silent. */
export const UNSHOWN: ViewComponent = { type: 'text', content: 'This could not be shown.' };

/** Joins the parts of a status line: figures that are each a label and a value, apart. */
export const STATUS_SEPARATOR = ' · ';

/** The keys of the two status views the usage makes: the line, and the lines behind its toggle. */
export const USAGE_KEY = 'usage';
export const DETAILS_KEY = 'usage-details';

/** What a view key may hold: anything else in an id becomes this. */
export const KEY_UNSAFE = /[^a-z0-9_-]/g;

/** What the page says when a request of the user's did not go through: fixed, never the server's text. */
export const PROBLEM_TEXT = {
  send: 'The prompt could not be sent.',
  stop: 'Stop could not be sent.',
  close: 'The conversation could not be closed.',
  skip: 'The approvals could not be skipped.',
  skipSome: 'Some approvals could not be skipped; the others were.',
} as const;

/** What the page knows of a conversation before its session is made. */
export const NOT_STARTED_STATUS: SessionStatus = {
  phase: 'connecting',
  busy: false,
  leftOut: 0,
  queued: 0,
  approvals: [],
  viewsLost: false,
  problem: undefined,
};
