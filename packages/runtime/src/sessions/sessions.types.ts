import type { SessionRegistry } from './sessions.service.js';
import type { NodeId } from '@sheavly/protocol/node/node.types';
import type {
  InboxMessage,
  SessionId,
  SessionInfo,
  SessionRef,
} from '@sheavly/protocol/session/session.types';
import type { ModelEffort, ModelId } from '@sheavly/protocol/model/model.types';
import type { PersistentNotice } from '@sheavly/protocol/notice/notice.types';
import type { TokenUsage } from '@sheavly/protocol/usage/usage.types';
import type { MessageId } from '@sheavly/protocol/message/message.types';
import type { EntryEvent } from '@sheavly/protocol/event/event.types';
import type { ItemEvent } from '@sheavly/protocol/item/item.types';

/**
 * What the session registry tells its listeners (`SessionRegistry.subscribe`). In-process only:
 * nothing of it is on the wire, where the tree channel carries a node's lifecycle.
 */
export type SessionUpdate =
  | { type: 'session_started'; session: SessionInfo }
  | { type: 'session_status'; session: SessionInfo }
  /** A message was queued for `session`; it sees it at its next model call. */
  | { type: 'session_message'; session: SessionInfo; message: InboxMessage }
  /** A conversation's prompt finished; the session stays open for the next (`lastOutcome`). */
  | { type: 'session_idle'; session: SessionInfo }
  /** The next prompt of a conversation started running in the same session. */
  | { type: 'session_resumed'; session: SessionInfo }
  /**
   * The model `session` runs on, at its start and at every switch. It is that session's model and
   * no other's: a sub-agent's never changes the conversation's, which is the main session's.
   * `session.modelId` is this, mirrored.
   */
  | { type: 'session_model'; session: SessionInfo; modelId: ModelId; effort?: ModelEffort }
  | { type: 'session_ended'; session: SessionInfo }
  /**
   * A sub-agent's ended session was forgotten by the registry once its report was delivered.
   * `session` is its last snapshot; its history stays readable.
   */
  | { type: 'session_released'; session: SessionInfo };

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

/** An event of a session's loop, as the feed carries it: `done` without its `messages`. */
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
 * What a stored conversation leaves for a registry to carry on from (`readRestoredLog`): every
 * live session as it last was, the sessions that had been released (as they last were: they come
 * back as released, not live, so a long conversation does not carry every sub-agent it ever had),
 * and what each one's last model call reported.
 */
export type StoredLog = {
  sessions: SessionInfo[];
  released?: SessionInfo[];
  lastTokens: SessionTokens[];
  messageContexts?: SessionMessage[];
  /**
   * The sessions a reopened conversation goes on with as they were, idle, under the node each had
   * (`TreeSessions.openNodes`); empty when there is no tree to read them from.
   */
  openNodes: ReadonlyMap<SessionId, NodeId>;
  /**
   * Since when each of those sessions that was idle when the process ended had been (`TreeSessions.idleSince`),
   * as the stored tree's `at`. A session that was running has none: its reopen is what idles it.
   */
  idleSince?: ReadonlyMap<SessionId, number>;
  /** What a restore from the channels could not put back or read; absent when it lost nothing. */
  gaps?: RestoreGaps;
};

/**
 * What a restore from the channels left out, as counts: `lostSessions` are the sub-agents it could
 * not put back (a node with no session id, what hangs from one, a node whose parent was not seen
 * before it), `factsUnknown` the sessions whose agent channel the store could not read, so their
 * last tokens or message may be missing. `noUsableTree` is set when the conversation has no tree to
 * restore from (a half form: channels with no tree and no stream, or a tree that cannot be gone on
 * from): it comes back with no sessions and its history intact. Never what any of them held.
 */
export type RestoreGaps = {
  lostSessions: number;
  factsUnknown: number;
  noUsableTree?: true;
};

/**
 * The sessions a stored tree holds, as `restoreSessions` takes them: the live ones and the released
 * ones, each in the order they started (a parent before its children). `nodesOf` names every node
 * a live session was, newest first, since a session that was reopened is several. `lost` counts the
 * sub-agents that cannot be put back: a node with no session id, what hangs from one, and a node
 * whose parent was not seen before it. `openNodes` names the live sessions a reopen goes on with:
 * those whose newest node is still open and whose parent is the node their parent session goes on
 * with (the main session needs no parent). A session stored under a parent node that has ended or
 * was lost since (a conversation written before a reopen kept its nodes) is not one of them.
 */
export type TreeSessions = {
  sessions: SessionInfo[];
  released: SessionInfo[];
  nodesOf: Map<SessionId, NodeId[]>;
  openNodes: Map<SessionId, NodeId>;
  /** Of the `openNodes` sessions whose node is idle, the time of the entry that made it so. */
  idleSince: Map<SessionId, number>;
  lost: number;
};

/** What a session's channels say of it: its last model call's tokens and its last user message. */
export type ChannelFacts = {
  /** Set when a call reported usage (`tokens` none when it reported none, which clears it). */
  usage?: { tokens: TokenUsage | undefined } | undefined;
  messageId?: MessageId | undefined;
};
