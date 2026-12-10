import type { StoreError } from '@sheavly/core/errors/store.errors';
import type { NodeCommandError } from '@sheavly/runtime/errors/node-commands.errors';
import type { ConversationsError } from '../errors/conversations.errors.js';

/**
 * How each way a command to a node is refused is told to a caller: a node that is not there is
 * `not_found`, one that has ended `node_ended`, and a command its kind cannot take `bad_request`.
 */
export const NODE_COMMAND_REFUSALS: Record<
  NodeCommandError['reason'],
  ConversationsError['reason']
> = {
  unknown_node: 'not_found',
  node_ended: 'node_ended',
  cannot_cancel: 'bad_request',
  cannot_message: 'bad_request',
  // The agent has not taken what is waiting for it: the sender tries again later, as for a full queue.
  inbox_full: 'cannot_queue',
};

/**
 * The most channel ids a `StoredChannelsProblem` lists: the true count is told beside them, so a
 * conversation with thousands of unreadable channels writes one short line, not thousands of ids.
 */
export const MAX_PROBLEM_CHANNELS = 8;

/**
 * The reasons of a `StoreError` that stop the migration for good: a log that breaks the append
 * rule, or a bad name, which no retry changes, so the failure is kept and the next open with
 * every channel as it was does not try again. Every other reason (`quota`, `failed`: a full disk,
 * a descriptor limit, permissions) can pass, so the next open tries again. A list of the ones to
 * keep, so a reason added to the store later is not kept until it is named here.
 */
export const RECORDED_STORE_REASONS: readonly StoreError['reason'][] = ['invalid'];

/**
 * The most entries a sub-agent's stored history may hold for a reopen to go on with it. A longer
 * one is read no further and the sub-agent is not gone on with (`agent_history_unreadable`), so a
 * reopen's memory and time are bounded however long a sub-agent ran.
 */
export const MAX_RESTORED_AGENT_HISTORY_ENTRIES = 20_000;

/**
 * The most bytes (the UTF-8 length of each entry's JSON) a sub-agent's stored history may hold for
 * a reopen to go on with it, counted as the entries are read (see
 * `MAX_RESTORED_AGENT_HISTORY_ENTRIES`): 32 MiB.
 */
export const MAX_RESTORED_AGENT_HISTORY_BYTES = 32 * 1024 * 1024;

/**
 * What a reopen reads of the sub-agents' histories at most: `each` bounds one history, and `total`
 * (50,000 entries, 64 MiB as UTF-8) all the histories it goes on with together. Once the total is
 * passed, the sub-agents not read yet are not gone on with (`agent_history_unreadable`), so a
 * reopen's memory is bounded by it and not by how many sub-agents there were.
 */
export const RESTORED_HISTORY_LIMITS = {
  each: {
    entries: MAX_RESTORED_AGENT_HISTORY_ENTRIES,
    bytes: MAX_RESTORED_AGENT_HISTORY_BYTES,
  },
  total: { entries: 50_000, bytes: 64 * 1024 * 1024 },
};

/**
 * The most sub-agents whose stored history a reopen reads to give back the report they owe the
 * main session. A sub-agent past it is treated as one whose history could not be read: no notice
 * is written, and the next reopen tries again (`agent_report_owed`).
 */
export const MAX_OWED_REPORT_READS = 100;

/**
 * How many prompts' attachments the host decodes, checks and stores at once, across every
 * conversation. Each one holds up to a message's worth of bytes in memory while it works; the rest
 * wait their turn, in the order they came, and give up when their request does.
 */
export const MAX_CONCURRENT_INGESTS = 4;

/**
 * How many upload bodies the host reads at once, across every conversation. A body is read before
 * its upload takes an ingest slot, so a slow client holds one of these and never an ingest slot or
 * its conversation's turn. A reader slot is held until the upload has its ingest slot (the bytes
 * wait in memory meanwhile), so at most this many bodies are being read or waiting for an ingest
 * slot, and at most `MAX_CONCURRENT_INGESTS` more are being ingested: 12 files of 32 MiB, 384 MiB,
 * in the worst case. The rest wait first come, first served.
 */
export const MAX_CONCURRENT_BODY_READS = 8;

/**
 * How many uploads one conversation holds at once, from the moment the host takes one up until it
 * is stored or refused: one reads its body, the rest wait for it. A request past this is refused
 * (`busy`) before its body is read.
 */
export const MAX_UPLOADS_PER_CONVERSATION = 8;

/**
 * How many uploads the host holds at once across every conversation (see
 * `MAX_UPLOADS_PER_CONVERSATION`): the bound on waiting sockets, since a waiting upload has read
 * nothing of its body. A request past this is refused (`busy`).
 */
export const MAX_UPLOADS_IN_FLIGHT = 64;

/** The title of a conversation that has no prompt yet, and of an older one nothing has titled. */
export const DEFAULT_CONVERSATION_TITLE = 'Conversation';

/** Where a prompt's lines end: CRLF, LF, CR, the line and paragraph separators and NEL. */
export const TITLE_LINE_BREAKS = /\r\n|[\n\r\u2028\u2029\u0085]/u;

/**
 * The source of the expression that matches an escape sequence a terminal would act on, with the
 * rest of it: CSI (`ESC [` or U+009B, parameters, intermediates, a final byte), OSC (`ESC ]` or
 * U+009D to BEL, `ESC \` or U+009C, or the end of the line), and any other `ESC` with its
 * intermediates and final byte. A string, not an expression literal, so no control character
 * stands in a pattern: the utils build the expression from it.
 */
export const TITLE_ESCAPE_SEQUENCE_SOURCE =
  '(?:\\u{1b}\\[|\\u{9b})[\\u{30}-\\u{3f}]*[\\u{20}-\\u{2f}]*[\\u{40}-\\u{7e}]' +
  '|(?:\\u{1b}\\]|\\u{9d})[^\\u{7}\\u{1b}\\u{9c}]*(?:\\u{7}|\\u{1b}\\\\|\\u{9c})?' +
  '|\\u{1b}[\\u{20}-\\u{2f}]*[\\u{30}-\\u{7e}]?';

/**
 * How much of a prompt a title is looked for in, in UTF-16 units, so a huge prompt costs a bounded
 * amount of work. A prompt whose first `TITLE_SCAN_CHARS` units hold nothing to make a title of
 * (only blank lines or control characters) has no title, whatever follows.
 */
export const TITLE_SCAN_CHARS = 4096;

/** The most UTF-16 units of one line a title cleans: a longer line is cut before it is read. */
export const TITLE_LINE_CHARS = 1000;

/**
 * What a title drops that is not white space: control and format characters (bidi overrides,
 * zero-width characters), lone surrogates, private-use characters and the tag characters. The
 * default-ignorable ones (fillers, the combining grapheme joiner, variation selectors) are the
 * protocol's `DEFAULT_IGNORABLE_PATTERN`, dropped as well: dropping an emoji variation selector may
 * change how an emoji is drawn, which is acceptable in a title.
 */
export const TITLE_DROPPED_CHARACTERS =
  /(?!\p{White_Space})[\p{Cc}\p{Cf}\p{Cs}\p{Co}\u{E0000}-\u{E007F}]/gu;

/** A run of white space, which a title makes one space. */
export const TITLE_WHITE_SPACE = /\p{White_Space}+/gu;

/** What a tool call's result says when the process ended before the call returned. */
export const INTERRUPTED_CALL =
  'The conversation was interrupted before this tool finished, so it returned nothing. Check its effects before relying on it.';
