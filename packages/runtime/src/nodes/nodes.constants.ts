import type { EntryEvent } from '@sheavly/protocol/event/event.types';

/**
 * The most entries one channel log keeps in memory: the newest. A reader that asks for an older
 * position is told it is gone (`cursor_out_of_range`) and starts from a snapshot of the tree.
 */
export const MAX_CHANNEL_ENTRIES = 1_000;

/**
 * What a node's title or status text may not hold, so it is valid on the wire: control characters
 * (newline and tab included), format characters, the line and paragraph separators, and lone
 * surrogates and private-use characters. The protocol's `SINGLE_LINE_PATTERN` refuses the same
 * class; a test holds the two together.
 */
export const NOT_ONE_LINE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}\p{Co}]+/gu;

/**
 * How many times the cap of a title or status is read before it is made one line, so a huge input
 * costs no more than a long one. Text made mostly of control characters and runs of space still
 * fills the cap, but one that opens with more than `max * HEAD_FACTOR` of them (1,600 for a
 * title) reads as blank: that is the price of the bound, and a title or status like that is not
 * one a person wrote.
 */
export const HEAD_FACTOR = 8;

/**
 * How long a streamed text delta waits for the ones after it before it is told live, in
 * milliseconds (`OpenItems`): the deltas of one window are one frame (about twenty frames a second
 * while a model streams), where one frame for each would be many times the text in lines.
 */
export const TEXT_DELTA_WINDOW_MS = 50;

/**
 * The most tool items one agent channel tracks as open at once (`OpenItems`): a model can start
 * many calls, and a tool can wait for an approval for as long as the user takes. A call past it is
 * neither sent live nor in a snapshot, and is told only when it completes.
 */
export const MAX_OPEN_TOOL_ITEMS = 64;

/**
 * The loop events an agent's channel does not store, since its `item` entries say what they did: a
 * reply's text and reasoning, and each tool call's start, its settling and the list of the turn's
 * calls. The loop still publishes them (the combined stream, the hooks and the replay read them),
 * and the migration reads them in a channel stored in the earlier form. Every other event is
 * stored as an `event` entry.
 */
export const ITEM_REPLACED_EVENT_TYPES = [
  'text_delta',
  'reasoning',
  'tool_call_started',
  'tool_batch',
  'tool_result',
  'task_running',
] as const satisfies readonly EntryEvent['type'][];

/**
 * The most of a launched task's output, in characters, a stored tool item keeps when the item does
 * not fit otherwise: the last of it, as the task's own `output` is the most recent part. A preview,
 * which the task's output log (`outputLog`) holds whole.
 */
export const MAX_TASK_PREVIEW_OUTPUT_CHARS = 2_048;

/**
 * The most of a launched task's command, error, description and reasons (its await reason and its
 * output log's), in characters each, a stored tool item keeps when the item does not fit
 * otherwise. With the output's bound, every character at six as JSON and the item's own header, it
 * is about 49,000 of the 65,536 characters an entry may be (`MAX_CHANNEL_ENTRY_CHARS`).
 */
export const MAX_TASK_PREVIEW_TEXT_CHARS = 1_024;

/**
 * The shape of a node of an extension's kind that was started with none: only a host scope that
 * checked the kind knows the version and cursor it was contributed with.
 */
export const DEFAULT_EXTENSION_SHAPE = { version: 1, cursor: 'sequence' } as const;

/**
 * The most entries one extension may write in one conversation over its whole life, on all its
 * nodes together, released ones included: the per-node quota alone resets when a node is released,
 * so start-fill-end-repeat would otherwise grow the conversation and its store without bound. The
 * entries it writes with `emit.entry` count, and so does every change it applies to a node.
 */
export const MAX_EXTENSION_ENTRIES_TOTAL = 20_000;

/** The most bytes of those entries and changes one extension may write in one conversation: 32 MiB. */
export const MAX_EXTENSION_ENTRY_BYTES_TOTAL = 32 * 1_024 * 1_024;

/** The title of a node whose own title is blank once it is one line. */
export const UNTITLED = 'untitled';

/**
 * The most an entry of the tree channel carries, as JSON: a quarter of what a store keeps
 * (`MAX_CHANNEL_ENTRY_CHARS`). The tree is what a sidebar needs, not each node's whole story (a
 * node's own channel and the conversation's stream have that), and a snapshot holds every node and
 * waiting approval at once: at its bounds (1,000 of each) it is about 32 MiB of JSON, not the 128 MiB
 * and more that full-size entries would make, which the server holds in memory and sends whole. A
 * command, an output or a message that does not fit is cut, and a cut approval says so.
 */
export const MAX_TREE_ENTRY_CHARS = 16_384;

/**
 * What an approval request whose command was cut to fit the tree channel may still offer there: to
 * skip it, never to run it or grant it from a text the client was not shown whole.
 */
export const CUT_APPROVAL_OPTIONS = ['skip', 'skip_with_message'] as const;

/** The longest tool name an approval request keeps when it is cut to fit the tree channel. */
export const MAX_CUT_TOOL_CHARS = 200;

/**
 * How long a cancel by node waits for the node to exit before it answers anyway: the kill was sent,
 * and the node's channel says when it ended. A process that cannot be killed (one that has left its
 * process group and holds its output open) never ends the task, and a cancel must not hold a
 * connection for ever.
 */
export const NODE_CANCEL_WAIT_MS = 10_000;

/**
 * How many channels' newest entries are read at once when a reopened conversation finds the
 * highest `order` it stored: a conversation has up to 5,000 channels, and each takes one small read.
 */
export const ORDER_READ_BATCH = 32;

/**
 * How many of an agent channel's newest entries a reopen reads to find its session's last token
 * report and last user message, each window read again from the channel's end when the one before
 * it held neither: most sessions are settled by the first, and none costs more than the last
 * (`MAX_TAIL`, what a store answers a tail with).
 */
export const RESTORE_TAIL_WINDOWS = [64, 256, 1000] as const;

/** How many sessions' agent channels a reopen reads at once. */
export const RESTORE_READ_BATCH = 32;

/**
 * What a reopened conversation adds to the highest `order` it could read when it could not read
 * every channel's newest entry (one is damaged, or the disk failed): the unread channel may hold
 * numbers above the rest, so the counter starts this far past, and a number is never repeated or
 * below one stored unless that channel holds a million more entries than the whole of the others.
 */
export const UNREADABLE_ORDER_GUARD = 1_000_000;

/**
 * What a reopened conversation adds to the highest node number it could read when it could not list
 * its stored channels (the store failed): a node whose channel is unseen may hold a number above the
 * rest, so the counter starts this far past, far beyond the few thousand channels and nodes a
 * conversation holds, and no new id is the name of a stored channel.
 */
export const UNREADABLE_NODE_ID_GUARD = 1_000_000;

/**
 * What of an agent node a reopen compares with the node its stored tree last held, to tell an agent
 * it goes on with that changed while the process was down (a run that was cut off) from one that
 * is as it was left: the fields a restore can set differently.
 */
export const RESTORED_AGENT_FIELDS = [
  'state',
  'lastOutcome',
  'status',
  'title',
  'modelId',
  'effort',
  'sessionId',
  'parent',
  'spawnedBy',
] as const;

/**
 * How many of an agent channel's newest entries a reopen looks through for the node the channel
 * last stored (its newest `opened` or `updated` entry). A bound, so a long channel is never read
 * whole; an agent that spoke more than this since its last update is not found, and a reopen then
 * writes one `updated` entry it could have spared.
 */
export const RESUMED_TAIL_ENTRIES = 32;

/**
 * Why a host closes an idle sub-agent on its own: the cap on idle sub-agents one agent keeps, how
 * long it sat idle, and the cap on the nodes of a conversation.
 */
export const CLOSED_NODE_REASONS = ['owner_cap', 'idle_time', 'node_cap'] as const;

/** The largest byte offset a cursor may hold: fifteen digits, so it reads back exactly. */
export const MAX_BYTE_OFFSET = 999_999_999_999_999;
