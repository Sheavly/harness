import type { z } from 'zod';
import type { CONVERSATION_CHANNEL_NAMES } from '../node/node.constants.js';
import type { RUN_START_CAUSES } from './channel.constants.js';

/** Why a run started: a user's prompt, or a wake that delivers finished background work. */
export type RunStartCause = (typeof RUN_START_CAUSES)[number];

/** What a cursor counts: the entries of a channel (`sequence`) or the bytes of its output (`byte`). */
export type CursorKind = 'sequence' | 'byte';

/** The name of one of the conversation's own channels, as opposed to a node's. */
export type ConversationChannelName = (typeof CONVERSATION_CHANNEL_NAMES)[number];

/**
 * What every channel of the conversation itself has: the entry that opens it and the one that
 * closes it (each of its own channel), the schema of all its entries, the schema of the snapshot a
 * subscriber starts from, and the one rule that folds its entries into a view (`applyTreeEntry`,
 * `applyUsageEntry`, `applyViewEntry`). `conversationChannelTable()` holds one for each name.
 */
export type ConversationChannelParts = {
  opened: z.ZodType;
  closed: z.ZodType;
  entry: z.ZodType;
  snapshot: z.ZodObject;
  /** The fold, whatever its parameters: a function the channel's own module exports. */
  fold: (params: never) => unknown;
};

/** What `compareEntryOrder` reads of an entry: where it is, when it was written, and its stamp if any. */
export type EntryPlace = {
  channel: string;
  cursor: string;
  at: number;
  order?: number | undefined;
};

/** What a channel's log is checked by, whatever else an entry holds. */
export type ChannelHead = {
  channel: string;
  cursor: string;
  type: string;
};
