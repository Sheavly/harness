/** What marks a character shown as its code point instead of itself: `⟦U+200B⟧`. */
export const ESCAPE_OPEN = '⟦';

export const ESCAPE_CLOSE = '⟧';

/**
 * The characters a presenter never draws as themselves: control, format (bidi, zero-width, tag),
 * surrogate, private-use and unassigned characters, line and paragraph separators, every space
 * but U+0020, variation selectors and the escape marks themselves, so a marker in the text can
 * never be mistaken for one the presenter wrote.
 */
export const HIDDEN_CHARACTERS =
  /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Zl}\p{Zp}\p{Zs}\u{FE00}-\u{FE0F}\u{E0100}-\u{E01EF}⟦⟧]/u;

/** The one space a line may hold as it is. */
const PLAIN_SPACE = ' ';

/** What stays as it is in text that may span lines. */
export const MULTILINE_KEPT = ['\n', '\t', PLAIN_SPACE] as const;

/** What stays as it is in text of one line. */
export const LINE_KEPT = [PLAIN_SPACE] as const;

/** The owner of every view a presenter makes. */
export const HARNESS_OWNER = { by: 'harness' } as const;

/** The view keys, by what is presented; the id of the thing follows. */
export const VIEW_KEYS = {
  message: 'message',
  toolCall: 'tool-call',
  approval: 'approval',
  nodeTree: 'node-tree',
  usage: 'usage',
} as const;

/** The most characters of one reply or result a presenter shows as text. */
export const MAX_SHOWN_TEXT_CHARS = 16_000;

/** The most characters of a view's title (the wire's `MAX_VIEW_TITLE_CHARS`; a presenter imports no views module). */
export const MAX_PRESENTED_TITLE_CHARS = 120;

/** The most characters of one line of model text a presenter shows (a title, a concern, a status). */
export const MAX_SHOWN_LINE_CHARS = 200;

/** The most characters of an approval's command shown; a longer one is cut, said, and then never approvable here. */
export const MAX_SHOWN_COMMAND_CHARS = 16_000;

/** The most characters of one concern or grant an approval view shows. */
export const MAX_SHOWN_CONCERN_CHARS = 400;

/** The most concerns and the most kept grants an approval view lists; what is over is said, and the answers that run the command are then withheld. */
export const MAX_SHOWN_CONCERNS = 20;

export const MAX_SHOWN_KEEPS = 20;

/** The most characters of the message a user types to skip with. */
export const MAX_SKIP_MESSAGE_CHARS = 2_000;

/** The label of the button for each option an approval offers. */
export const APPROVAL_OPTION_LABELS = {
  approve: 'Approve',
  allow_session: 'Allow for this session',
  always_allow: 'Always allow',
  skip: 'Skip',
  skip_with_message: 'Skip with message',
} as const;

/** The component id of each option's button or form. */
export const APPROVAL_OPTION_IDS = {
  approve: 'approve',
  allow_session: 'allow-session',
  always_allow: 'always-allow',
  skip: 'skip',
  skip_with_message: 'skip-message',
} as const;

/** The options that run the command or grant it: never offered for a command the user was not shown whole. */
export const RUNNING_APPROVAL_OPTIONS = ['approve', 'allow_session', 'always_allow'] as const;

/** The most nodes the task tree draws, and how deep they nest as sections; what is over is counted, never silently dropped. */
export const MAX_SHOWN_NODES = 40;

export const MAX_SHOWN_NODE_DEPTH = 5;

/** The most context windows the usage view draws as progress. */
export const MAX_SHOWN_CONTEXTS = 8;

/** The most characters of a message a user types to a node. */
export const MAX_NODE_MESSAGE_FIELD_CHARS = 2_000;

/** The node states from which a node can still be stopped, and those it can be written to. */
export const STOPPABLE_NODE_STATES = ['running'] as const;

export const MESSAGEABLE_NODE_STATES = ['running', 'idle'] as const;

/** The most characters of a tool call's input shown as JSON. */
export const MAX_SHOWN_INPUT_CHARS = 4_000;

/**
 * The tools whose output is a node's: their view binds a log to the node and never holds the
 * output. A name, not an import: the generic runtime knows no coding tool.
 */
export const COMMAND_TOOLS = ['run_command'] as const;

/** What a presenter says when everything else failed: the item is never lost, only its detail. */
export const UNSHOWN_ITEM_TEXT = 'This item could not be shown.';

/** Said under text shown as plain text because its formatting was refused. */
export const PLAIN_TEXT_NOTE = 'Shown as plain text: its formatting was too large to read safely.';
