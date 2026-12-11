import { randomUUID } from 'node:crypto';
import { now } from '@sheavly/core/clock/clock.helper';
import type { LegacyStream } from '@sheavly/core/store/store.types';
import { readRestoredLog } from './channel-restore.helper.js';
import { checkedParent } from './child-check.helper.js';
import { closeAgent } from './close-agent.helper.js';
import { restoreSessions } from './restore.helper.js';
import { releaseSubtree } from './release.helper.js';
import { ReleasedSessions } from './released-sessions.service.js';
import { RestoredAgents } from './restored-agents.service.js';
import { SessionNodes } from './session-nodes.service.js';
import type { NodeRegistry } from '../nodes/node-registry.service.js';
import type { ReleasedSession } from '../nodes/nodes.types.js';
import type { NodeId } from '@sheavly/protocol/node/node.types';
import type { NodeOwners } from '../tasks/tasks.types.js';
import { lineageOf } from './lineage-ids.helper.js';
import { missingSession } from './missing-session.helper.js';
import { readStoredLog } from './stored-log.helper.js';
import { Inboxes } from './inboxes.service.js';
import { RunFeed } from './run-feed.service.js';
import { LastTokens } from './last-tokens.service.js';
import { MessageContexts } from './message-contexts.service.js';
import { assertCanSend, assertIdle, assertOpen } from './send-check.helper.js';
import { notifyAll } from './listeners.helper.js';
import { isOpen, refOf, toEntryEvent } from './sessions.utils.js';
import type {
  InboxMessage,
  RunOutcome,
  SessionId,
  SessionInfo,
  SessionRef,
} from '@sheavly/protocol/session/session.types';
import { isMainSession } from '@sheavly/protocol/session/session.utils';
import { sessionIdSchema } from '@sheavly/protocol/session/session.validator';
import type { CallId } from '@sheavly/protocol/message/message.types';
import type { ModelEffort, ModelId, ModelSelection } from '@sheavly/protocol/model/model.types';
import type { AgentEvent } from '@sheavly/protocol/event/event.types';
import type { TokenUsage } from '@sheavly/protocol/usage/usage.types';
import type { ItemEvent } from '@sheavly/protocol/item/item.types';
import type { QueuedNotice, SessionMessage, SessionUpdate, StoredLog } from './sessions.types.js';

type Listener = (update: SessionUpdate) => void;

/**
 * Every session of one main run, as a tree: the main session, its sub-agents and theirs. A
 * sub-agent can only start under a running session that is in this registry, so none floats free,
 * and never deeper than `MAX_SESSION_DEPTH`. Status reports and endings are pushed to listeners
 * (`subscribe`).
 *
 * It also hears the whole tree's loops: every event a session's loop publishes (`publish`) and
 * every item (`publishItem`) goes to the run feed, in the order it was made (`subscribeRun`).
 * Nothing is numbered or kept here: what is stored of a run is what the channel writers make of
 * the feed.
 */
export class SessionRegistry {
  /** Each session is an agent node: its state and links live in the node registry. */
  readonly #sessions: SessionNodes;
  #listeners = new Set<Listener>();
  #inboxes = new Inboxes();
  #lastTokens: LastTokens;
  readonly #messageContexts: MessageContexts;
  /** What was released, in process or before a reopen: a released session is not a live one. */
  readonly #released = new ReleasedSessions();
  /** What the loops publish, events and items, heard in one order as it happens (`subscribeRun`). */
  readonly #run = new RunFeed();
  /** The sub-agents a reopen went on with, until someone claims them (`takeRestoredAgents`). */
  readonly #restoredAgents: RestoredAgents;

  /**
   * With `resume` (read by `readRestoredLog`), it carries on a stored conversation: its sessions
   * are back, and `restoredMain()` is the main session, idle for the next prompt. A session the
   * log says goes on (`StoredLog.openNodes`) keeps its node id and comes back idle, a sub-agent
   * too (`restoredMain()` and `takeRestoredAgents()`); one that was running is `interrupted`. Any
   * other sub-agent that was still open when the process died is closed: it is not run again.
   */
  constructor(options: { resume?: StoredLog; nodes?: NodeRegistry } = {}) {
    const { resume, nodes } = options;

    this.#sessions = new SessionNodes(nodes);
    this.#lastTokens = new LastTokens(resume?.lastTokens);
    this.#messageContexts = new MessageContexts(resume?.messageContexts);

    const goingOn = resume
      ? restoreSessions({
          stored: resume.sessions,
          released: { into: this.#released, sessions: resume.released ?? [] },
          openNodes: resume.openNodes,
          sessions: this.#sessions,
          emit: (update) => this.#emit(update),
        })
      : [];

    this.#restoredAgents = new RestoredAgents({
      agents: goingOn.map(refOf),
      idleSince: resume?.idleSince,
    });
  }

  /**
   * Reads a conversation's stream of the earlier form once, in order, for `new SessionRegistry({
   * resume })` to carry on from. Throws a `StoreError` when the entries have a gap.
   */
  static readonly readStoredLog: (stream: LegacyStream) => Promise<StoredLog> = readStoredLog;

  /**
   * What a reopen carries on from, read from the conversation's channels and not its stream when it
   * has a tree (`readRestoredLog`); one without is read from the stream of the earlier form, as
   * `readStoredLog` does.
   */
  static readonly readRestoredLog: typeof readRestoredLog = readRestoredLog;

  /** The registry every node of this conversation is in: sessions, and the tasks that share it. */
  get nodes(): NodeRegistry {
    return this.#sessions.registry;
  }

  /** The node a session is, or none for an unknown or released session. */
  nodeIdOf(id: SessionId): NodeId | undefined {
    return this.#sessions.nodeIdOf(id);
  }

  /** The session that is the node `nodeId`, the way back of `nodeIdOf`: none for a node that is no session, or a released one. */
  sessionIdOf(nodeId: NodeId): SessionId | undefined {
    return this.#sessions.sessionOfNode(nodeId);
  }

  /** What a `TaskRegistry` needs to share these nodes: `new TaskRegistry(sessions.nodeOwners)`. */
  get nodeOwners(): NodeOwners {
    return { nodes: this.nodes, nodeIdOf: (id) => this.nodeIdOf(id) };
  }

  /** Associates activity with this user message; existing children keep their own origin. */
  setMessage(context: SessionMessage): void {
    this.#require(context.sessionId);
    this.#messageContexts.set(context);
  }

  /**
   * The user message session `id`'s activity is associated with now (`setMessage`): the prompt it
   * answers. None before a prompt, and for a sub-agent started before one. Unknown ids read as none.
   */
  readonly messageOf = (id: SessionId) => this.#messageContexts.get(id);

  /** Starts the main session (depth 1). */
  startMain(params: { title: string; id?: SessionId }): SessionRef {
    const id = params.id ?? sessionIdSchema.parse(randomUUID());

    return this.#add({ id, rootId: id, depth: 1, title: params.title });
  }

  /**
   * Starts a sub-agent session under `parentId`, which `startedByCall` (a call in the parent's
   * history) started, on `model` when it is given: the node and the `session_started` it announces
   * carry the model from the start, so a card drawn for the start can say it. Throws if the parent
   * is unknown or ended, or at the depth cap.
   */
  startChild(params: {
    parentId: SessionId;
    startedByCall: CallId;
    title: string;
    model?: ModelSelection | undefined;
  }): SessionRef {
    const { parentId, startedByCall, title, model } = params;
    const parent = checkedParent({ parentId, parent: this.#sessions.get(parentId) });

    return this.#add({
      id: sessionIdSchema.parse(randomUUID()),
      parentId,
      startedByCall,
      rootId: parent.rootId,
      depth: parent.depth + 1,
      title,
      model,
    });
  }

  /**
   * Records the model session `id` runs on, at its start and at each switch, and announces it
   * (`session_model`). It is that session's only: a sub-agent's model never changes the main
   * session's. Setting the model it already has is not announced again. Throws for an unknown
   * session, and for one that has ended: its model is the one it ran on.
   */
  setModel(params: { id: SessionId; modelId: ModelId; effort?: ModelEffort }): void {
    const { id, modelId, effort } = params;
    const session = this.#require(id);

    assertOpen({ session, consequence: 'its model is the one it ran on' });

    if (!this.#sessions.setModel({ id, modelId, effort })) return;

    this.#emit({
      type: 'session_model',
      session: this.#require(id),
      modelId,
      ...(effort && { effort }),
    });
  }

  /** A sub-agent's own status report ("editing core package"). Ignored once the session ended. */
  report(params: { id: SessionId; status: string }): void {
    const session = this.#require(params.id);

    if (session.state !== 'running') return;

    this.#sessions.report(params);
    this.#emit({ type: 'session_status', session: this.#require(params.id) });
  }

  /**
   * Retitles a session and announces it as a `session_status` update, whose snapshot carries the
   * new title (so a stored conversation restores it). Ignored once the session ended, and for the
   * title it already has. Throws for an unknown or released session.
   */
  setTitle(params: { id: SessionId; title: string }): void {
    if (!isOpen(this.#require(params.id).state)) return;

    if (this.#sessions.setTitle(params)) {
      this.#emit({ type: 'session_status', session: this.#require(params.id) });
    }
  }

  /**
   * Ends a running or idle session for good, with how its last run finished. Ending twice keeps
   * the first ending.
   */
  end(params: { id: SessionId; state: RunOutcome }): void {
    const session = this.#require(params.id);

    if (!isOpen(session.state)) return;

    this.#sessions.end(params);
    this.#emit({ type: 'session_ended', session: this.#require(params.id) });
    this.#inboxes.wake(params.id); // nobody waits on an ended session's inbox
  }

  /**
   * A conversation's prompt finished, and the session stays open for the next: `outcome` is how
   * that run ended. Only a running session goes idle; otherwise this does nothing.
   */
  idle(params: { id: SessionId; outcome: RunOutcome }): void {
    const session = this.#require(params.id);

    if (session.state !== 'running') return;

    this.#sessions.idle(params);
    this.#emit({ type: 'session_idle', session: this.#require(params.id) });
  }

  /** The next prompt of a conversation starts: an idle session runs again. Throws otherwise. */
  resume(id: SessionId): void {
    assertIdle(this.#require(id));
    this.#sessions.resume(id);
    this.#emit({ type: 'session_resumed', session: this.#require(id) });
  }

  /**
   * Queues a message for a running or idle session; its loop delivers it at the next model call
   * (an idle session's, at its next prompt), without stopping anything. `from` is `'user'`, or a session id, which must be an ancestor of the
   * target: a session steers only its own sub-agents (and theirs). Throws otherwise, and
   * `inbox_full` when others wait and the inbox holds `MAX_QUEUED_MESSAGES` messages, or this one
   * would take them past `MAX_QUEUED_MESSAGE_CHARS` characters (see `Inboxes.add`).
   */
  send(params: { id: SessionId; content: string; from: InboxMessage['from'] }): void {
    const { id, content, from } = params;
    const session = this.#require(id);

    assertCanSend({ session, from, lineage: this.lineage(id) });

    const message: InboxMessage = { from, content, sentAt: now() };

    // Queued first: a full inbox throws, and no `session_message` is told for what was refused.
    this.#inboxes.add({ id, message });
    this.#emit({ type: 'session_message', session, message });
  }

  /**
   * Queues an extension's notice, already checked by its host, for a running or idle session; its
   * loop publishes it, in order, at the next turn (an idle session's, at its next prompt). Throws
   * `session_ended` for a session that has ended, never drops it silently: the extension that
   * emitted it learns its notice went nowhere. Throws for an unknown or released session too,
   * `invalid_notice` for a notice the protocol's schema refuses (checked whatever the caller did,
   * since history reads it back) and `outbox_full` past `MAX_QUEUED_NOTICES`.
   */
  queueNotice(params: { id: SessionId; notice: QueuedNotice }): void {
    this.#inboxes.addNotice({ session: this.#require(params.id), notice: params.notice });
  }

  /** Removes and returns the session's queued extension notices, oldest first. */
  readonly takeNotices = (id: SessionId): QueuedNotice[] => this.#inboxes.takeNotices(id);

  /**
   * Forgets an ended session and every sub-agent under it, with their queued messages, last
   * tokens and message ids, and returns how many sessions went. Throws `session_running` if any
   * of them is still open. Each session that went is announced (`session_released`), and a later
   * `publish` for it throws `session_released`.
   */
  release(id: SessionId): number {
    this.#require(id);

    const released = releaseSubtree({
      id,
      sessions: this.#sessions,
      holders: [this.#inboxes, this.#lastTokens, this.#messageContexts],
    });

    for (const session of released) {
      this.#released.record(session);
      this.#emit({ type: 'session_released', session });
    }

    return released.length;
  }

  /**
   * For the loop, once a sub-agent's report is delivered: releases the ended sub-agent `id` and
   * what it started, and returns whether it did. Refuses nothing by throwing: an open session
   * under it (a grandchild still being cancelled), a main session and an id already released or
   * unknown are left alone. The loop does not retry: it delivers a report once.
   */
  releaseAgent(id: SessionId): boolean {
    const session = this.#sessions.get(id);

    if (!session || !('parentId' in session)) return false;

    if (this.#sessions.openBelow(id)) return false;

    this.release(id);

    return true;
  }

  /**
   * Closes the sub-agent `id`, which is idle: ends it and every idle session under it, and releases
   * them (`closeAgent`). Returns false and changes nothing when one is running, or `id` is a main
   * session, unknown or released.
   */
  closeAgent(id: SessionId): boolean {
    return closeAgent({ registry: this, id });
  }

  /** Whether `id` was a session of this registry that has since been released. */
  isReleased(id: SessionId): boolean {
    return this.#released.has(id);
  }

  /**
   * The sessions released so far with when each started. Their stored history stays readable, so
   * what searches a conversation's history asks for them here, and only for these two facts.
   */
  releasedStarts(): { id: SessionId; startedAt: number }[] {
    return this.#released.starts();
  }

  /**
   * The sessions released so far as the tree records a release: id, parent and start. The tree
   * writer reads them to write the releases a reopen restored from the stream did not announce.
   */
  releasedSessions(): ReleasedSession[] {
    return this.#released.sessions();
  }

  /** Removes and returns the session's queued messages, oldest first. */
  readonly takeMessages = (id: SessionId): InboxMessage[] => this.#inboxes.take(id);

  readonly hasMessages = (id: SessionId): boolean => this.#inboxes.has(id);

  /**
   * Resolves when a message arrives for the session (or it ends). For a loop waiting idle.
   * Aborting `signal` drops the wait, for a caller that stopped waiting.
   */
  nextMessage(id: SessionId, signal?: AbortSignal): Promise<void> {
    return this.#inboxes.next(id, signal);
  }

  /** How many callers wait on the session's inbox: none is left behind by one that gave up. */
  readonly inboxWaiters = (id: SessionId): number => this.#inboxes.waiting(id);

  get(id: SessionId): SessionInfo | undefined {
    return this.#sessions.get(id);
  }

  list(): SessionInfo[] {
    return this.#sessions.list();
  }

  /** The sessions `id` started directly. */
  children(id: SessionId): SessionInfo[] {
    return this.list().filter((session) => 'parentId' in session && session.parentId === id);
  }

  /** `id` and every ancestor, up to the main session (last). */
  lineage(id: SessionId): SessionInfo[] {
    return lineageOf({ id, sessions: this.#sessions });
  }

  /** Calls `listener` for every update from now on. Returns a function that stops it. */
  subscribe(listener: Listener): () => void {
    this.#listeners.add(listener);

    return () => {
      this.#listeners.delete(listener);
    };
  }

  /**
   * Tells the run feed (`subscribeRun`) about an event of session `sessionId`'s loop, at once, in
   * the order published, stamped once with the time and the user message the session is
   * associated with now. The loop publishes each event as it releases it, so a session's events
   * keep their own order. `done` goes without its `messages` (`toEntryEvent`): they hold the whole
   * history so far. Throws for an unknown or released session, and `unpublishable_event` for an
   * event the feed cannot copy while something listens (a part it cannot do without is not
   * copyable), which fails the run rather than leave the writers without an event they would
   * have stored.
   */
  publish(params: { sessionId: SessionId; event: AgentEvent }): void {
    const { sessionId } = params;
    const event = toEntryEvent(params.event);

    this.#require(sessionId);
    this.#lastTokens.observe({ sessionId, event });
    this.#run.publish({
      sessionId,
      messageId: this.#messageContexts.get(sessionId),
      at: now(),
      event,
    });
  }

  /**
   * Tells the run feed (`subscribeRun`) about an item event of session `sessionId`'s loop, at
   * once, with the user message the session is associated with now. An item of a session the registry does not know
   * (unknown or released) is dropped, where `publish` refuses an event: an event is what a run is
   * made of, so one that cannot be published fails the run, but an item is told as it happens and
   * nothing waits for it, so one that cannot be told must not fail the run or leave its tools
   * running. With no listener it is not even stamped.
   */
  publishItem(params: { sessionId: SessionId; event: ItemEvent }): void {
    const { sessionId, event: item } = params;

    if (!this.#sessions.get(sessionId) || !this.#run.listening) return;

    const messageId = this.#messageContexts.get(sessionId);

    this.#run.publish({ sessionId, messageId, at: now(), item });
  }

  /**
   * Calls `listener` for every event (`publish`) and item event (`publishItem`) from now on, in
   * the order published, synchronously. A publish from inside a listener is delivered after the
   * record being delivered has reached every listener. A listener that throws is isolated as the
   * others are. Each record is a frozen copy, made only while something listens. Returns a
   * function that stops it.
   */
  readonly subscribeRun: RunFeed['subscribe'] = (listener) => this.#run.subscribe(listener);

  /**
   * What the session's last model call reported, for its loop to tell the agent how full its
   * context is. It survives the session's runs (a conversation's next prompt) and a restore, and
   * is none before a call that reported usage.
   */
  lastTokens(id: SessionId): TokenUsage | undefined {
    return this.#lastTokens.get(id);
  }

  /**
   * Clears the session's last reported tokens, for when the history they described was replaced
   * (a summary): the next model call reports its own. Held in memory only, so a conversation
   * reopened before that call reads the stored, older numbers.
   */
  forgetLastTokens(id: SessionId): void {
    this.#require(id);
    this.#lastTokens.forget(id);
  }

  #add(params: SessionRef & { title: string; model?: ModelSelection | undefined }): SessionRef {
    const session = this.#sessions.add(params);

    if ('parentId' in session) {
      this.#messageContexts.inherit({ sessionId: session.id, parentId: session.parentId });
    }

    this.#emit({ type: 'session_started', session });

    return refOf(session);
  }

  /**
   * The main session of a restored conversation: the one a prompt resumes. Undefined for a
   * registry that was not restored.
   */
  restoredMain(): SessionRef | undefined {
    const main = this.#sessions.list().find(isMainSession);

    return main && refOf(main);
  }

  /**
   * The sub-agents a reopened conversation went on with, idle, parents first, handed out once: the
   * first caller owns them and a second finds none. With `accept`, a caller claims only the ones it
   * returns true for (asked parents first) and the rest stay for a later caller. Empty for a
   * registry that was not restored.
   */
  takeRestoredAgents(accept?: (agent: SessionRef) => boolean): SessionRef[] {
    return this.#restoredAgents.take(accept);
  }

  /**
   * Since when a sub-agent a reopen went on with had been idle, as the stored tree says (the time
   * of the entry that idled it), however often the conversation was reopened. Undefined for any
   * other session, and for one that was running when the process ended: its reopen idles it now,
   * and the next reopen reads that time. Still answers after the agent was claimed.
   */
  restoredIdleSince(id: SessionId): number | undefined {
    return this.#restoredAgents.idleSince(id);
  }

  #require(id: SessionId): SessionInfo {
    const session = this.#sessions.get(id);

    if (!session) throw missingSession({ id, released: this.#released });

    return session;
  }

  #emit(update: SessionUpdate): void {
    const snapshot = { ...update, session: { ...update.session } };

    notifyAll({ listeners: this.#listeners, value: snapshot });
  }
}
