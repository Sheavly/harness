import type { Hook } from '@sheavly/core/hook/hook.types';
import type { Provider } from '@sheavly/core/provider/provider.types';
import type { HistoryLog } from '@sheavly/core/store/store.types';
import type { SummaryOptions } from '@sheavly/core/summary/summary.types';
import type { Tool } from '@sheavly/core/tool/tool.types';
import type { HistoryMessage } from '@sheavly/protocol/history/history.types';
import type { CallId } from '@sheavly/protocol/message/message.types';
import type { ModelEffort, ModelId, ModelSelection } from '@sheavly/protocol/model/model.types';
import type {
  InboxMessage,
  SessionId,
  SessionInfo,
  SessionRef,
} from '@sheavly/protocol/session/session.types';
import type { SessionUpdate } from './sessions.types.js';

/** The updates `SessionInfoView.onLifecycle` delivers: a session's state changes, never a message. */
export type SessionLifecycleUpdate = Extract<
  SessionUpdate,
  {
    type:
      'session_started' | 'session_idle' | 'session_resumed' | 'session_ended' | 'session_released';
  }
>;

/**
 * Read-only metadata of every session of the run, for the `session:read` grant. It carries no
 * message content, no inbox, no way to change a session and no `RunSession`.
 */
export type SessionInfoView = {
  get(id: SessionId): SessionInfo | undefined;
  list(): SessionInfo[];
  /** Whether `id` was a session of the run that has since been released. */
  isReleased(id: SessionId): boolean;
  /** The sessions released so far and when each started: their history stays readable. */
  releasedStarts(): { id: SessionId; startedAt: number }[];
  /** Calls `listener` for every lifecycle update from now on; returns a function that stops it. */
  onLifecycle(listener: (update: SessionLifecycleUpdate) => void): () => void;
};

/** What `ChildSessionScope.runChild` runs: one nested agent loop, to its end. */
export type RunChildParams = {
  /** A child this scope started (`startChild`): the scope refuses any other session. */
  child: SessionRef;
  provider: Provider;
  tools: Tool[];
  hooks: Hook[];
  instructions: string;
  messages: HistoryMessage[];
  signal: AbortSignal;
  summary?: SummaryOptions;
  /** Told with the history so far, whole, before the run and again when it ends. */
  keepHistory?: (messages: readonly HistoryMessage[]) => void;
  /**
   * Called once the loop has returned or failed, before the child's tasks are cancelled: stop
   * listening to the child here, and the updates that cancelling produces are not delivered.
   */
  onRunEnd?: () => void;
};

/** How a nested loop ended (`reason`, `completed` when it finished) and its whole history. */
export type RunChildResult = { reason: string; messages: HistoryMessage[] };

/**
 * The sub-agent sessions one extension owns, checked against `sub-agent:create` (`startChild`,
 * `setModel`, `runChild`, `close`), `sub-agent:message` (`send`), `sub-agent:observe` (`onUpdate`) and
 * `sub-agent:report` (`report`). Every `id` must be a child this scope owns (one it started, or
 * adopted from a reopened conversation with `adoptRestored`), and the parent of a new child the
 * main session or an owned child. It never exposes the registry, the loop's
 * `RunSession`, `end`, `idle`, `resume`, `release` or the inboxes. `runChild` owns the plumbing
 * into the loop: it passes the full registries to it and cancels the child's tasks when it ends.
 */
export type ChildSessionScope = {
  /**
   * Throws for an unknown or ended parent, the depth cap and a `startedByCall` a sibling used. With
   * a `model` the child starts on it, so what announces its start already says it.
   */
  startChild(params: {
    parentId: SessionId;
    startedByCall: CallId;
    title: string;
    model?: ModelSelection | undefined;
  }): SessionRef;
  setModel(params: { id: SessionId; modelId: ModelId; effort?: ModelEffort }): void;
  /** `from` is the main session or an owned child, never `'user'`. */
  send(params: {
    id: SessionId;
    content: string;
    from: Exclude<InboxMessage['from'], 'user'>;
  }): void;
  report(params: { id: SessionId; status: string }): void;
  /** Calls `listener` for every update of an owned child; returns a function that stops it. */
  onUpdate(listener: (update: SessionUpdate) => void): () => void;
  runChild(params: RunChildParams): Promise<RunChildResult>;
  /**
   * Closes an owned child that is idle with nothing owed: ends it and its idle descendants as
   * completed and releases them, so their sessions and histories leave memory (the stored channels
   * stay readable). Returns false and changes nothing when it is not idle, a run of it is in
   * flight, or a task of it still holds a report that has not been delivered.
   */
  close(id: SessionId): boolean;
  /**
   * Takes ownership of the sub-agents a reopened conversation went on with, idle, as they were
   * before it was closed: afterwards the scope acts on them like on a child it started (`runChild`,
   * `send`, `close`). Only those whose parent is the main session or a child it owns already are
   * taken, parents first, and no more than the scope may own at once; the rest stay as they were
   * and remain claimable by a later call. Restored children are adopted by the first extension
   * with `sub-agent:create` that asks, and a second finds only what the first left. Empty for a
   * conversation that was not reopened.
   */
  adoptRestored(): SessionRef[];
};

/** A session whose stored history can be read: the main session or a sub-agent, live or released. */
export type HistorySession = { id: SessionId; main: boolean; startedAt: number };

/**
 * The stored histories of the sessions under a caller, read only, for the `history:read` grant.
 * Every call names the session it is for: that session and every session started under it, at any
 * depth and released ones included, are readable, and nothing else is. A session of another
 * branch, an ancestor of the caller and one that never was read alike, as nothing. There is no way
 * to write a log, and no store behind it that an extension could reach.
 */
export type HistoryReader = {
  /**
   * `sessionId` and every session started under it, in the order they started (the main session
   * first on a tie, then by id), so a cursor keeps its place when a session is released. Nothing
   * for a session that never was.
   */
  sessions(sessionId: SessionId): HistorySession[];
  /**
   * The history of `target` for reading, or nothing when `target` is not among
   * `sessions(sessionId)`.
   */
  log(params: { sessionId: SessionId; target: SessionId }): Pick<HistoryLog, 'read'> | undefined;
};
