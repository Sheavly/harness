import type { SessionRegistry } from './sessions.service.js';
import type { NodeId } from '@sheavly/protocol/node/node.types';
import type { SessionId, SessionInfo, SessionRef } from '@sheavly/protocol/session/session.types';
import type { PersistentNotice } from '@sheavly/protocol/notice/notice.types';
import type { StreamEntry } from '@sheavly/protocol/stream/stream.types';
import type { TokenUsage } from '@sheavly/protocol/usage/usage.types';
import type { MessageId } from '@sheavly/protocol/message/message.types';
import type { EntryEvent } from '@sheavly/protocol/event/event.types';
import type { ItemEvent } from '@sheavly/protocol/item/item.types';

/**
 * An extension's notice, already checked by the extension host, waiting in a session's outbox
 * for its loop to publish it.
 */
export type QueuedNotice = Extract<PersistentNotice, { kind: 'extension-notice' }>;

/** A session's originating user message, retained when its parent starts another prompt. */
export type SessionMessage = { sessionId: SessionId; messageId: MessageId };

/** Who and when a run feed record is about: its session, that session's user message, and the time. */
type RunStamp = {
  sessionId: SessionId;
  /** The user message the session's activity is associated with then; undefined before a prompt. */
  messageId: MessageId | undefined;
  /** Stamped once, when the registry was told. */
  at: number;
};

/** An event of a session's loop, as the stream keeps it: `done` without its `messages`. */
export type EventRecord = RunStamp & { event: EntryEvent };

/** An item event of a session's loop. */
export type ItemRecord = RunStamp & { item: ItemEvent };

/**
 * One thing a session's loop told the registry (`SessionRegistry.publish`, `publishItem`), as the
 * run feed delivers it (`RunFeed`): an event or an item event, with its stamp. Not the migration's
 * `RunRecord`, which is a stored run.
 */
export type FeedRecord = EventRecord | ItemRecord;

/** What hears the run feed (`SessionRegistry.subscribeRun`). */
export type FeedListener = (record: FeedRecord) => void;

/** The tokens a session's last model call reported. */
export type SessionTokens = { sessionId: SessionId; tokens: TokenUsage };

/** The session a run belongs to: which registry it is tracked in, and which session it is. */
export type RunSession = {
  registry: SessionRegistry;
  ref: SessionRef;
};

/**
 * What a stored conversation leaves for a registry to carry on from (`readStoredLog`): the `seq`
 * the next entry gets, the newest entries as a live log keeps them, every live session as its last
 * update left it, the sessions that had been released (as they last were: they come back as
 * released, not live, so a long conversation does not carry every sub-agent it ever had), and what
 * each one's last model call reported.
 */
export type StoredLog = {
  next: number;
  tail: StreamEntry[];
  sessions: SessionInfo[];
  released?: SessionInfo[];
  lastTokens: SessionTokens[];
  messageContexts?: SessionMessage[];
  /** What a restore from the channels could not put back or read; absent when it lost nothing. */
  gaps?: RestoreGaps;
};

/**
 * What a restore from the channels left out, as counts: `lostSessions` are the sub-agents it could
 * not put back (a node with no session id, what hangs from one, a node whose parent was not seen
 * before it), `factsUnknown` the sessions whose agent channel the store could not read, so their
 * last tokens or message may be missing. Never what any of them held.
 */
export type RestoreGaps = { lostSessions: number; factsUnknown: number };

/**
 * The sessions a stored tree holds, as `restoreSessions` takes them: the live ones and the released
 * ones, each in the order they started (a parent before its children). `nodesOf` names every node
 * a live session was, newest first, since a session that was reopened is several. `lost` counts the
 * sub-agents that cannot be put back: a node with no session id, what hangs from one, and a node
 * whose parent was not seen before it.
 */
export type TreeSessions = {
  sessions: SessionInfo[];
  released: SessionInfo[];
  nodesOf: Map<SessionId, NodeId[]>;
  lost: number;
};

/** What a session's channels say of it: its last model call's tokens and its last user message. */
export type ChannelFacts = {
  /** Set when a call reported usage (`tokens` none when it reported none, which clears it). */
  usage?: { tokens: TokenUsage | undefined } | undefined;
  messageId?: MessageId | undefined;
};

/**
 * Which entries of the combined stream a listener gets. No `sessionId`: every session's. With
 * one: that session's, and with `subtree` also its sub-agents' (and theirs). `replay` first sends
 * every matching entry so far, so a UI that opens a sub-agent's panel late sees it from its start.
 */
export type EntryFilter = {
  sessionId?: SessionId;
  subtree?: boolean;
  replay?: boolean;
};
