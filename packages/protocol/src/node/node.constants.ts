/**
 * The name of the conversation's tree channel. A node's channel is named by its id, so no node
 * may have this one.
 */
export const TREE_CHANNEL_NAME = 'tree';

/**
 * The name of the conversation's usage channel: what each node's model calls have used, and the
 * total. A node's channel is named by its id, so no node may have this one.
 */
export const USAGE_CHANNEL_NAME = 'usage';

/**
 * The name of the conversation's views channel: the keyed, owned trees of components a UI draws,
 * as state a late client can start from. A node's channel is named by its id, so no node may have
 * this one.
 */
export const VIEWS_CHANNEL_NAME = 'views';

/**
 * The channels of the conversation itself, as opposed to a node's (named by its id): each is named
 * by a fixed word that no node may have and no extension may take, numbers its entries, and has a
 * view a subscriber can start from (`snapshot`). The tree is the first, usage the second and views
 * the third; a new one is added here, and the schemas, the subscription and the host take it from
 * this list.
 */
export const CONVERSATION_CHANNEL_NAMES = [
  TREE_CHANNEL_NAME,
  USAGE_CHANNEL_NAME,
  VIEWS_CHANNEL_NAME,
] as const;

/**
 * A node's id: lowercase letters, digits, hyphens and underscores, so it is safe in a message and
 * cannot collide with another by case on a case-insensitive disk, or look like `Tree`.
 */
export const NODE_ID_PATTERN = /^[a-z0-9][a-z0-9_-]*$/;

/** The longest a node id may be, in characters. */
export const MAX_NODE_ID_CHARS = 128;

/**
 * The letter a built-in node's id starts with. It is for whoever reads an id (`a1` is an agent);
 * nothing branches on it, since the node's `kind` is its kind.
 */
export const BUILT_IN_NODE_ID_PREFIXES = { agent: 'a', command: 'c', service: 's' } as const;

/** The letter the id of a node of a kind an extension contributes starts with. */
export const EXTENSION_NODE_ID_PREFIX = 'x';

/**
 * An id the node registry minted: a kind's letter (`BUILT_IN_NODE_ID_PREFIXES` and
 * `EXTENSION_NODE_ID_PREFIX`) and the counter, a whole number from 1 of at most 15 digits, so it
 * is read back exactly. A test holds the letters to those constants. An id that is not of this
 * form (a UUID a conversation stored earlier, a test's name) is still a node id.
 */
export const COUNTER_NODE_ID_PATTERN = /^[acsx]([1-9][0-9]{0,14})$/;

/**
 * The last number a counter id can hold: fifteen digits, the most `COUNTER_NODE_ID_PATTERN` reads
 * back. A registry that would mint the number after it refuses instead (`NodeIds`), since an id it
 * could not read again would not be counted when a conversation is reopened. A test holds it to the
 * pattern.
 */
export const MAX_NODE_COUNTER = 999_999_999_999_999;

/**
 * One line of plain text: none of the characters the terminal escapes (control characters, which
 * include newline and tab, format characters such as a zero-width joiner, and the line and
 * paragraph separators), and no lone surrogate or private-use character, which are not text. A
 * title with a newline would draw as several lines and could pass for a prompt of its own. The
 * terminal's own class is `\p{Cc}\p{Cf}\p{Zl}\p{Zp}`; this refuses that and a little more. It does
 * not make a title trustworthy: look-alike letters, a run of combining marks and a title that is
 * only like another's are accepted, so a front end never takes a title for an identity.
 */
export const SINGLE_LINE_PATTERN = /^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}\p{Co}]+$/u;

/**
 * Text that shows as nothing: spaces of every kind, and the Hangul fillers and the Braille blank,
 * which draw as empty. A title or a status text of only these is blank.
 */
export const BLANK_PATTERN = /^[\s\u115F\u3164\uFFA0\u2800]*$/u;

/**
 * A character that draws nothing and is not white space: the fillers, the combining grapheme
 * joiner, the variation selectors, U+180E and the like. A conversation's title may hold none, and
 * the cleaner that titles a conversation from a prompt drops them.
 */
export const DEFAULT_IGNORABLE_PATTERN = /\p{Default_Ignorable_Code_Point}/u;

/** The longest a node's title may be, in characters. */
export const MAX_NODE_TITLE_CHARS = 200;

/** The longest a node's status text may be, in characters. */
export const MAX_NODE_STATUS_CHARS = 200;

/**
 * The longest a command node's `command` may be. It is a bound for the wire, not a limit the
 * system puts on a command (a script's steps run as separate processes, so the line as a whole has
 * none, and `run_command` takes any length): whoever builds the node's body for the wire shortens
 * a longer line, as for `reason` and `error`. The node registry holds only a node's title and
 * status, and shortens those.
 */
export const MAX_NODE_COMMAND_CHARS = 131_072;

/** The longest a tool call's id may be: a provider's own, far below this. */
export const MAX_NODE_CALL_ID_CHARS = 200;

/** The longest a command node's `description` may be: the model's note on what it runs. */
export const MAX_NODE_DESCRIPTION_CHARS = 2_000;

/** The longest the `await_tasks` reason a node carries may be: the notice's own bound. */
export const MAX_NODE_REASON_CHARS = 1_000;

/**
 * The most of a command's output a node carries, the most recent part: the runtime keeps this many
 * characters of it (`MAX_TASK_OUTPUT_CHARS`, pinned equal by a test there), and the complete
 * output is its channel's.
 */
export const MAX_NODE_OUTPUT_CHARS = 30_000;

/** The longest an error text a node, a closed entry or the tree channel carries may be. */
export const MAX_NODE_ERROR_CHARS = 2_000;

/**
 * The most nodes one snapshot of the tree holds, ended ones included. The node registry refuses a
 * node past it, so a snapshot never has to be refused instead.
 */
export const MAX_TREE_NODES = 1_000;

/**
 * The most nodes a restart notice lists by id and kind; the rest are only counted. Each listed node
 * is at most about 420 characters of JSON (an id and an extension's qualified kind at their
 * longest), so a full list stays near half of what an entry of the tree channel may hold.
 */
export const MAX_RESTART_LOST_NODES = 20;

/**
 * The most entries an extension may write on one node's channel, `opened` and `closed` (the host's)
 * not counted. The host refuses one past it, so a node cannot grow the conversation's log without
 * bound.
 */
export const MAX_NODE_ENTRIES = 1_000;

/**
 * The most bytes the entries an extension writes on one node's channel may hold together, each
 * counted as its serialized JSON in UTF-8 (`opened` and `closed` not counted).
 */
export const MAX_NODE_ENTRY_BYTES = 1_048_576;

/**
 * Names an extension may not take: the built-in node kinds and the conversation's own channels, so
 * an extension's kind or event can never read as one of ours. A test holds it to
 * `CONVERSATION_CHANNEL_NAMES`.
 */
export const RESERVED_EXTENSION_NAMES = [
  'agent',
  'command',
  'service',
  'tree',
  'usage',
  'views',
] as const;

/** What a node is refused with when its state, end time and last outcome disagree. */
export const INCONSISTENT_NODE_MESSAGE =
  'A node is not its own parent; an open node has no endedAt and only an agent is idle; an ended one has an endedAt, and an ended agent has the last outcome its state comes from';
