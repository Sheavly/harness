import type { CallId } from '@sheavly/protocol/message/message.types';
import type { ModelEffort, ModelId, ModelSelection } from '@sheavly/protocol/model/model.types';
import type { NodeId } from '@sheavly/protocol/node/node.types';
import type {
  RunOutcome,
  SessionId,
  SessionInfo,
  SessionRef,
} from '@sheavly/protocol/session/session.types';
import { isMainSession } from '@sheavly/protocol/session/session.utils';
import { sessionIdSchema } from '@sheavly/protocol/session/session.validator';
import { SessionError } from '../errors/sessions.errors.js';
import { NodeRegistry } from '../nodes/node-registry.service.js';
import type { NodeRecord } from '../nodes/nodes.types.js';
import { restoredFieldsOf, sessionDetailsOf } from './session-nodes.utils.js';

/** What a session was given that its node keeps only a wire-safe copy of. */
type Given = { title: string; status?: string; startedByCall?: CallId };

/**
 * The sessions of a conversation, as `SessionInfo` views of the agent nodes of a `NodeRegistry`.
 * A session's state, parent, title, model, times and outcome live in its node, so the node
 * machine is the one that moves it; this keeps the session id each node answers to, and builds the
 * `SessionInfo` a UI and the loop have always read from it. Every method hands out copies.
 */
export class SessionNodes {
  readonly registry: NodeRegistry;
  readonly #nodeOf = new Map<SessionId, NodeId>();
  readonly #sessionOf = new Map<NodeId, SessionId>();
  /**
   * What a session was given, as given: its node holds a copy made fit for the wire (one line, capped),
   * which would change a title with a newline or a zero-width joiner, a blank status, or a long
   * call id for every caller of a session. The session reads back what it was given.
   */
  readonly #given = new Map<SessionId, Given>();

  constructor(registry: NodeRegistry = new NodeRegistry()) {
    this.registry = registry;
  }

  /** The node a session is, or none for an id this registry never had or has released. */
  nodeIdOf(id: SessionId): NodeId | undefined {
    return this.#nodeOf.get(id);
  }

  /** The session that is the node `nodeId`, the way back of `nodeIdOf`; none for a node that is no session or was released. */
  sessionOfNode(nodeId: NodeId): SessionId | undefined {
    return this.#sessionOf.get(nodeId);
  }

  get(id: SessionId): SessionInfo | undefined {
    const nodeId = this.#nodeOf.get(id);
    const node = nodeId === undefined ? undefined : this.registry.get(nodeId);

    return node && this.#viewOf(node);
  }

  /** Every session, in the order they started: a parent before the sessions it started. */
  list(): SessionInfo[] {
    return this.registry
      .list()
      .filter((node) => this.#sessionOf.has(node.id))
      .map((node) => this.#viewOf(node));
  }

  /**
   * The first main session started: where an approval asked outside the loop goes. Throws when
   * the conversation has none.
   */
  firstMainId(): SessionId {
    const main = this.list().find(isMainSession);

    if (!main) {
      throw new SessionError({
        reason: 'unknown_session',
        sessionId: sessionIdSchema.parse('main'),
        message: 'An approval outside a session needs a main session to go under',
      });
    }

    return main.id;
  }

  /** `id` and every session under it, the session itself first; none for an unknown id. */
  subtree(id: SessionId): SessionInfo[] {
    const root = this.get(id);

    if (!root) return [];

    const found = [root];

    for (const session of this.list()) {
      if ('parentId' in session && found.some((member) => member.id === session.parentId)) {
        found.push(session);
      }
    }

    return found;
  }

  /** Starts the session `params` names, running, under its parent, on `model` when it has one. */
  add(params: SessionRef & { title: string; model?: ModelSelection | undefined }): SessionInfo {
    this.#refuseDuplicate(params.id);

    const parent = 'parentId' in params ? this.#require(params.parentId) : undefined;
    const node = this.registry.open({
      kind: 'agent',
      sessionId: params.id,
      title: params.title,
      ...(params.model && { modelId: params.model.modelId, effort: params.model.effort }),
      ...(parent && {
        parent,
        spawnedBy: 'startedByCall' in params ? params.startedByCall : undefined,
      }),
    });

    this.#link({
      session: params.id,
      node: node.id,
      given: {
        title: params.title,
        ...('startedByCall' in params && { startedByCall: params.startedByCall }),
      },
    });

    return this.#viewOf(node);
  }

  /**
   * Puts back a session as a stored conversation left it; its parent must be back already. With a
   * `nodeId` its node keeps the id it had (`NodeRegistry.restore`); without one a node is minted.
   */
  restore(params: { session: SessionInfo; nodeId?: NodeId | undefined }): SessionInfo {
    const { session, nodeId } = params;

    this.#refuseDuplicate(session.id);

    const parent = 'parentId' in session ? this.#require(session.parentId) : undefined;
    const node = this.registry.restore({
      ...(nodeId !== undefined && { id: nodeId }),
      kind: 'agent',
      sessionId: session.id,
      title: session.title,
      startedAt: session.startedAt,
      ...('parentId' in session && parent && { parent, spawnedBy: session.startedByCall }),
      ...(session.modelId && { modelId: session.modelId }),
      ...(session.effort && { effort: session.effort }),
      ...restoredFieldsOf(session),
    });

    this.#link({
      session: session.id,
      node: node.id,
      given: {
        title: session.title,
        ...(session.status !== undefined && { status: session.status }),
        ...('startedByCall' in session && { startedByCall: session.startedByCall }),
      },
    });

    return this.#viewOf(node);
  }

  /**
   * A session's own status report, kept as given. The node keeps a copy fit for the wire, and
   * ignores one with nothing in it, so the session still reads back what it was told.
   */
  report(params: { id: SessionId; status: string }): void {
    const nodeId = this.#require(params.id);
    const given = this.#given.get(params.id);

    if (given) given.status = params.status;

    this.registry.setStatus({ id: nodeId, status: params.status });
  }

  /**
   * Retitles a session, kept as given like the title it started with; the node keeps a copy fit for
   * the wire. Returns whether the session's title changed.
   */
  setTitle(params: { id: SessionId; title: string }): boolean {
    const { id, title } = params;
    const nodeId = this.#require(id);
    const given = this.#given.get(id);

    if (!given || given.title === title) return false;

    given.title = title;
    this.registry.setTitle({ id: nodeId, title });

    return true;
  }

  /**
   * The first session still open in `id`'s subtree, or `id` itself when what is open is a command, a
   * service or another node that is not a session: either way the subtree cannot be released yet.
   */
  openBelow(id: SessionId): SessionInfo | undefined {
    const open = this.registry
      .subtree(this.#require(id))
      .find((node) => node.state === 'running' || node.state === 'idle');

    return open && this.get(this.#sessionOf.get(open.id) ?? id);
  }

  /** Returns whether the model changed: the same model and effort are not a change. */
  setModel(params: { id: SessionId; modelId: ModelId; effort?: ModelEffort | undefined }): boolean {
    const { id, modelId, effort } = params;

    return this.registry.setModel({ id: this.#require(id), modelId, effort });
  }

  idle(params: { id: SessionId; outcome: RunOutcome }): void {
    this.registry.idle({ id: this.#require(params.id), outcome: params.outcome });
  }

  resume(id: SessionId): void {
    this.registry.resume(this.#require(id));
  }

  end(params: { id: SessionId; state: RunOutcome }): void {
    this.registry.endAgent({ id: this.#require(params.id), outcome: params.state });
  }

  /** Closes a session left open by a server that stopped as lost: the repair of a reopen. */
  lose(id: SessionId): void {
    this.registry.lose(this.#require(id));
  }

  /** Forgets the ended session `id` and what it started; returns them as they last were. */
  release(id: SessionId): SessionInfo[] {
    const subtree = this.subtree(id);

    this.registry.release(this.#require(id));

    for (const session of subtree) {
      const nodeId = this.#nodeOf.get(session.id);

      this.#nodeOf.delete(session.id);
      this.#given.delete(session.id);
      if (nodeId !== undefined) this.#sessionOf.delete(nodeId);
    }

    return subtree;
  }

  /**
   * Two sessions under one id would leave the first's node orphaned, never released, and in the
   * registry for good: refused, for a session started or one stored twice.
   */
  #refuseDuplicate(id: SessionId): void {
    if (!this.#nodeOf.has(id)) return;

    throw new SessionError({
      reason: 'duplicate_session',
      sessionId: id,
      message: `Session ${id} already exists`,
    });
  }

  #link(params: { session: SessionId; node: NodeId; given: Given }): void {
    this.#nodeOf.set(params.session, params.node);
    this.#sessionOf.set(params.node, params.session);
    this.#given.set(params.session, params.given);
  }

  #require(id: SessionId): NodeId {
    const nodeId = this.#nodeOf.get(id);

    if (nodeId === undefined) {
      throw new SessionError({
        reason: 'unknown_session',
        sessionId: id,
        message: `Unknown session ${id}`,
      });
    }

    return nodeId;
  }

  #sessionIdOf(nodeId: NodeId): SessionId {
    const id = this.#sessionOf.get(nodeId);

    if (id === undefined) {
      throw new SessionError({
        reason: 'unknown_session',
        sessionId: sessionIdSchema.parse(nodeId),
        message: `Node ${nodeId} is not a session`,
      });
    }

    return id;
  }

  #viewOf(node: NodeRecord): SessionInfo {
    const lineage = this.registry.lineage(node.id);
    const root = lineage.at(-1);
    const id = this.#sessionIdOf(node.id);
    const given = this.#given.get(id);
    const details = {
      ...sessionDetailsOf({
        node,
        id,
        title: given?.title ?? node.title,
        status: given?.status ?? node.status,
      }),
      rootId: this.#sessionIdOf(root?.id ?? node.id),
    };

    // A sub-agent is a node with a parent; the call that started it is any string, an empty one too.
    if (node.parent === undefined) return { ...details, depth: 1 };

    const startedByCall = given?.startedByCall ?? node.spawnedBy;

    if (startedByCall === undefined) {
      throw new SessionError({
        reason: 'unknown_session',
        sessionId: details.id,
        message: `Session ${details.id} has a parent but no tool call that started it`,
      });
    }

    return {
      ...details,
      depth: lineage.length,
      parentId: this.#sessionIdOf(node.parent),
      startedByCall,
    };
  }
}
