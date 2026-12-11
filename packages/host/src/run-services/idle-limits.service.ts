import type { SessionId } from '@sheavly/protocol/session/session.types';
import type { ApprovalRegistry } from '@sheavly/runtime/approvals/approvals.service';
import { NodeError } from '@sheavly/runtime/errors/nodes.errors';
import { SessionError } from '@sheavly/runtime/errors/sessions.errors';
import type { SessionRegistry } from '@sheavly/runtime/sessions/sessions.service';
import type { TaskRegistry } from '@sheavly/runtime/tasks/tasks.service';
import { closeForgettable } from './close-forgettable.helper.js';
import type { ClosedAgents } from './closed-agents.service.js';
import type { IdleAgents } from './idle-agents.service.js';
import type { ForgetReason } from './idle-agents.types.js';

/**
 * When the host lets an idle sub-agent go on its own: past an owner's cap of idle sub-agents, and
 * when a start finds no room. One instance per `runServices` call, shared by every extension's
 * child-sessions scope. Internal to the host; no extension sees it.
 *
 * It only ever closes through `closeForgettable`, so the never-forget rules hold, and only the
 * sub-agents the owner itself started. The least recently active goes first (by idle-since, never
 * by start time); one the rules protect is skipped and the next is tried.
 *
 * Which of an owner's sub-agents are candidates, and counted, is the caller's `among`: a scope
 * passes the ones its own extension started, so one extension's starts never close another's. The
 * per-owner cap, which no start triggers, takes the extension of the agent that went idle from
 * `peersOf`; an agent no extension has claimed (a restored one nobody adopted yet) has none, and
 * then all of the owner's children are candidates.
 *
 * Precondition: built after the `IdleAgents` over the same registry, which it reads. Its
 * subscription lives as long as the registry, so nothing needs stopping.
 */
export class IdleLimits {
  readonly #registry: SessionRegistry;
  readonly #tasks: TaskRegistry;
  readonly #approvals: ApprovalRegistry;
  readonly #agents: IdleAgents;
  readonly #closed: ClosedAgents;
  /** The most idle sub-agents an owner keeps; 0 or undefined for no cap. */
  readonly #maxIdlePerOwner: number;
  readonly #peersOf: (id: SessionId) => ReadonlySet<SessionId> | undefined;

  constructor(params: {
    registry: SessionRegistry;
    tasks: TaskRegistry;
    approvals: ApprovalRegistry;
    agents: IdleAgents;
    closed: ClosedAgents;
    /** The most idle sub-agents an owner keeps: a whole number, 0 or none for no cap. */
    maxIdlePerOwner?: number | undefined;
    /**
     * The sub-agents the extension that started `id` started, a live set; undefined when no
     * extension has claimed `id`. Without it the per-owner cap counts all of an owner's children.
     */
    peersOf?: ((id: SessionId) => ReadonlySet<SessionId> | undefined) | undefined;
  }) {
    this.#peersOf = params.peersOf ?? (() => undefined);
    this.#registry = params.registry;
    this.#tasks = params.tasks;
    this.#approvals = params.approvals;
    this.#agents = params.agents;
    this.#closed = params.closed;
    this.#maxIdlePerOwner = params.maxIdlePerOwner ?? 0;

    if (this.#maxIdlePerOwner > 0) this.#enforceWhenAgentsIdle();
  }

  /**
   * Closes the least recently active idle sub-agent `ownerId` started that the never-forget rules
   * allow, with the whole subtree under it, and returns whether one was closed. The ones the rules
   * protect are skipped, the next least recently active is tried; with none closable nothing
   * changes. Only the ones in `among` are candidates when it is given. Synchronous, so nothing
   * starts work on the agent between the check and the close.
   */
  closeLeastRecent(params: {
    ownerId: SessionId;
    reason: ForgetReason;
    among?: ReadonlySet<SessionId> | undefined;
  }): boolean {
    const { ownerId, reason, among } = params;

    return this.#idleChildrenOf({ ownerId, among }).some(
      (id) =>
        'closed' in
        closeForgettable({
          id,
          ownerId,
          reason,
          registry: this.#registry,
          tasks: this.#tasks,
          approvals: this.#approvals,
          agents: this.#agents,
          closed: this.#closed,
        }),
    );
  }

  /**
   * Closes the owner's least recently active idle sub-agents (`closeLeastRecent`) until it keeps
   * no more than the cap, or none that is left can be closed: past the cap with everything left
   * protected it changes nothing and the next call tries again. With `among` only those are
   * counted and closed. A no-op without a cap.
   */
  keepWithinCap(params: { ownerId: SessionId; among?: ReadonlySet<SessionId> | undefined }): void {
    const { ownerId, among } = params;

    if (this.#maxIdlePerOwner <= 0) return;

    while (this.#idleChildrenOf({ ownerId, among }).length > this.#maxIdlePerOwner) {
      if (!this.closeLeastRecent({ ownerId, reason: 'owner_cap', among })) return;
    }
  }

  /**
   * The sub-agents `ownerId` started that are idle, least recently active first, only those in
   * `among` when it is given. Ties keep the registry's order, which is the order they started in.
   * One with no idle-since is not counted: the clock is the only thing that says how recently it
   * was active.
   */
  #idleChildrenOf(params: {
    ownerId: SessionId;
    among: ReadonlySet<SessionId> | undefined;
  }): SessionId[] {
    const { ownerId, among } = params;

    return this.#registry
      .list()
      .flatMap((session) => {
        const since = this.#agents.idleSince(session.id);
        const candidate = among === undefined || among.has(session.id);

        return 'parentId' in session &&
          session.parentId === ownerId &&
          since !== undefined &&
          candidate
          ? [{ id: session.id, since }]
          : [];
      })
      .sort((first, second) => first.since - second.since)
      .map(({ id }) => id);
  }

  /**
   * A sub-agent going idle may put its owner over the cap. Checked in a microtask: closing inside
   * the registry's own announcement would send the closed sessions' updates to the listeners that
   * have not heard of this idle yet, out of order. The extension of the agent that went idle is
   * read now, while it still claims it.
   */
  #enforceWhenAgentsIdle(): void {
    this.#registry.subscribe((update) => {
      const { session } = update;

      if (update.type !== 'session_idle' || !('parentId' in session)) return;

      const { parentId } = session;
      const among = this.#peersOf(session.id);

      queueMicrotask(() => {
        try {
          this.keepWithinCap({ ownerId: parentId, among });
        } catch (caughtError) {
          // A registry that refuses (a session gone or a node refused while the microtask waited)
          // would be an uncaught exception that ends the server, for a cap that is only a
          // courtesy: the check is made again at the next idle or start. Anything else is a bug
          // and still surfaces.
          if (!(caughtError instanceof SessionError || caughtError instanceof NodeError)) {
            throw caughtError;
          }
        }
      });
    });
  }
}
