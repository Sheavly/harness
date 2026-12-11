import type { RunAttachments } from '@sheavly/core/attachment/attachment.types';
import type { ChildSessionScope } from '@sheavly/extension/run-services/run-services.types';
import type { CallId } from '@sheavly/protocol/message/message.types';
import { MAX_TREE_NODES } from '@sheavly/protocol/node/node.constants';
import type { SessionId, SessionRef } from '@sheavly/protocol/session/session.types';
import { NodeError } from '@sheavly/runtime/errors/nodes.errors';
import { SessionError } from '@sheavly/runtime/errors/sessions.errors';
import type { NodeChannelWriter } from '@sheavly/runtime/nodes/node-channel-writer.service';
import type { SessionRegistry } from '@sheavly/runtime/sessions/sessions.service';
import type { TaskRegistry } from '@sheavly/runtime/tasks/tasks.service';
import { ChildRunningError, ScopeLimitError } from '../errors/scopes.errors.js';
import { runChildLoop } from './child-run.helper.js';
import type { IdleAgents } from './idle-agents.service.js';
import type { IdleLimits } from './idle-limits.service.js';
import { requireOpenSession } from './open-session.helper.js';
import { MAX_SCOPE_CHILDREN } from './run-services.constants.js';
import type { RunLoop } from './run-services.types.js';
import type { ScopeGuard } from './scope-guard.service.js';
import { subtreeOf } from './subtree-of.helper.js';

/**
 * `ChildSessionScope` for one extension. It remembers the sub-agents it started, and those it
 * adopted from a reopened conversation (`adoptRestored`), in a private set, so another extension's
 * scope, built over the same registry, owns its own, and acts only on those: any other id reads as
 * an unknown session. The registry and the task registry stay
 * private; `runChild` is the one place they reach the loop.
 */
export class ChildSessionsScope implements ChildSessionScope {
  readonly #guard: ScopeGuard<'child-sessions'>;
  readonly #registry: SessionRegistry;
  readonly #tasks: TaskRegistry;
  readonly #main: SessionRef;
  readonly #runLoop: RunLoop;
  readonly #channels: NodeChannelWriter | undefined;
  readonly #attachments: RunAttachments | undefined;
  /** Private frozen records: only copies of them ever leave the scope. */
  readonly #owned = new Map<SessionId, SessionRef>();
  /** The shared IdleAgents: idle times and the runs in flight of every extension's scope. */
  readonly #idle: IdleAgents;
  /** The shared idle limits: what makes room at a limit, and keeps an owner within its cap. */
  readonly #limits: IdleLimits;
  /** The children this extension has started, shared with its `background-tasks` scope. */
  readonly #started: Set<SessionId>;

  constructor(params: {
    guard: ScopeGuard<'child-sessions'>;
    registry: SessionRegistry;
    tasks: TaskRegistry;
    main: SessionRef;
    runLoop: RunLoop;
    /** The run's attachment types and store, given to every child run so the tree shares them. */
    attachments?: RunAttachments | undefined;
    /** The conversation's node channels, when it keeps them: each child's says what it was asked. */
    channels?: NodeChannelWriter | undefined;
    started?: Set<SessionId>;
    /** The run's shared idle-agents service, whose running set `runChild` uses. */
    idle: IdleAgents;
    /** The run's shared idle limits, built over the same registry and `idle`. */
    limits: IdleLimits;
  }) {
    this.#idle = params.idle;
    this.#limits = params.limits;
    this.#channels = params.channels;
    this.#attachments = params.attachments;
    this.#started = params.started ?? new Set();
    this.#guard = params.guard;
    this.#registry = params.registry;
    this.#tasks = params.tasks;
    this.#main = Object.freeze({ ...params.main });
    this.#runLoop = params.runLoop;
    Object.freeze(this);
  }

  startChild: ChildSessionScope['startChild'] = (params) => {
    const { parentId, startedByCall, title } = params;

    this.#guard.enter('startChild');

    if (parentId !== this.#main.id) this.#requireOwned(parentId);

    this.#limits.keepWithinCap({ ownerId: parentId, among: this.#started });
    this.#requireRoom(parentId);

    const child = this.#startChildMakingRoom({ parentId, startedByCall, title });

    this.#owned.set(child.id, Object.freeze({ ...child }));
    this.#started.add(child.id);

    // A different object from the one kept: whatever the caller does to it, the scope's own
    // record (what the loop is handed) stays as the registry made it.
    return Object.freeze({ ...child });
  };

  setModel: ChildSessionScope['setModel'] = (params) => {
    this.#guard.enter('setModel');
    this.#requireOwned(params.id);
    this.#registry.setModel(params);
  };

  send: ChildSessionScope['send'] = (params) => {
    this.#guard.enter('send');
    this.#requireOwned(params.id);

    if (params.from !== this.#main.id) this.#requireOwned(params.from);

    this.#registry.send(params);
  };

  report: ChildSessionScope['report'] = (params) => {
    this.#guard.enter('report');
    this.#requireOwned(params.id);
    this.#registry.report(params);
  };

  onUpdate: ChildSessionScope['onUpdate'] = (listener) => {
    this.#guard.enter('onUpdate');

    return this.#guard.track(
      this.#registry.subscribe((update) => {
        if (this.#owned.has(update.session.id)) listener(update);
      }),
    );
  };

  // Async so a refusal rejects, like any failure of the run, instead of throwing before a promise exists.
  runChild: ChildSessionScope['runChild'] = async (params) => {
    this.#guard.enter('runChild');

    const { child: given, ...run } = params;

    const child = this.#requireOwned(given.id);

    requireOpenSession({ sessions: this.#registry, id: child.id, refused: 'it cannot run' });

    if (this.#idle.isRunning(child.id)) throw new ChildRunningError({ sessionId: child.id });

    this.#idle.markRunning(child.id);

    try {
      return await runChildLoop({
        runLoop: this.#runLoop,
        registry: this.#registry,
        tasks: this.#tasks,
        child,
        run,
        attachments: this.#attachments,
        channels: this.#channels,
      });
    } finally {
      this.#idle.unmarkRunning(child.id);
    }
  };

  close: ChildSessionScope['close'] = (id) => {
    this.#guard.enter('close');
    this.#requireOwned(id);

    if (!this.#closable(id) || !this.#registry.closeAgent(id)) return false;

    this.#forgetReleased();

    return true;
  };

  adoptRestored: ChildSessionScope['adoptRestored'] = () => {
    this.#guard.enter('adoptRestored');
    this.#forgetReleased();

    const adopted: SessionRef[] = [];

    // Parents first, so a child under a sub-agent adopted a moment ago finds it owned. Only what is
    // adopted is claimed: what does not fit under the bound, or hangs from a session this scope
    // does not own, stays claimable for a later call.
    this.#registry.takeRestoredAgents((child) => {
      if (this.#owned.size >= MAX_SCOPE_CHILDREN || !('parentId' in child)) return false;

      if (child.parentId !== this.#main.id && !this.#owned.has(child.parentId)) return false;

      this.#owned.set(child.id, Object.freeze({ ...child }));
      this.#started.add(child.id);
      adopted.push(Object.freeze({ ...child }));

      return true;
    });

    return adopted;
  };

  /**
   * Refuses a new child under `parentId` when the scope holds `MAX_SCOPE_CHILDREN` already. A
   * child released elsewhere (the loop releases an ended sub-agent) is forgotten first, so it stops
   * counting. A sub-agent that stayed idle is not released by its delivery, so at the limit the
   * least recently active idle one `parentId` started is closed to make room (`IdleLimits`, which
   * never closes one with work in hand or a report owed). Only what this scope started under
   * `parentId` is closed: with none of it closable the start fails, even when other owners' or
   * other extensions' idle agents are there, since closing those frees nothing in this scope.
   */
  #requireRoom(parentId: SessionId): void {
    this.#forgetReleased();

    if (this.#owned.size < MAX_SCOPE_CHILDREN) return;

    this.#limits.closeLeastRecent({ ownerId: parentId, reason: 'node_cap', among: this.#started });
    this.#forgetReleased();

    if (this.#owned.size >= MAX_SCOPE_CHILDREN) {
      throw new ScopeLimitError({ limit: MAX_SCOPE_CHILDREN, what: 'sub-agents' });
    }
  }

  /**
   * Starts the child in the registry. When the conversation holds `MAX_TREE_NODES` nodes, closes
   * the least recently active closable idle agent this scope started under the starter, and tries
   * once more; with none
   * closable it fails as `ScopeLimitError`. A second refusal is thrown as it is: nothing loops.
   * Commands and services have no such step and keep the registry's own error.
   */
  #startChildMakingRoom(params: {
    parentId: SessionId;
    startedByCall: CallId;
    title: string;
  }): SessionRef {
    try {
      return this.#registry.startChild(params);
    } catch (caughtError) {
      if (!(caughtError instanceof NodeError) || caughtError.reason !== 'too_many_nodes') {
        throw caughtError;
      }

      const made = this.#limits.closeLeastRecent({
        ownerId: params.parentId,
        reason: 'node_cap',
        among: this.#started,
      });

      if (!made) throw new ScopeLimitError({ limit: MAX_TREE_NODES, what: 'nodes' });

      return this.#registry.startChild(params);
    }
  }

  /**
   * Whether `id` is idle with nothing owed: no run in flight and no task still held for it or for
   * a session under it, since closing it closes them too and a report they owe would be lost.
   */
  #closable(id: SessionId): boolean {
    if (this.#registry.get(id)?.state !== 'idle' || this.#idle.isRunning(id)) return false;

    const members = subtreeOf({ id, registry: this.#registry });

    return !this.#tasks
      .list()
      .some((task) => task.agentSessionId !== undefined && members.has(task.agentSessionId));
  }

  /** Stops counting the children the registry no longer has. */
  #forgetReleased(): void {
    for (const id of new Set([...this.#owned.keys(), ...this.#started])) {
      if (this.#registry.get(id)) continue;

      this.#owned.delete(id);
      this.#started.delete(id);
    }
  }

  /** The session `id` if this scope started it; anything else is refused as unknown. */
  #requireOwned(id: SessionId): SessionRef {
    const child = this.#owned.get(id);

    if (child) return child;

    throw new SessionError({
      reason: 'unknown_session',
      sessionId: id,
      message: `Unknown session ${id}`,
    });
  }
}
