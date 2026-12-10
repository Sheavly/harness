import type { RunAttachments } from '@sheavly/core/attachment/attachment.types';
import type { ChildSessionScope } from '@sheavly/extension/run-services/run-services.types';
import type { SessionId, SessionRef } from '@sheavly/protocol/session/session.types';
import { SessionError } from '@sheavly/runtime/errors/sessions.errors';
import type { NodeChannelWriter } from '@sheavly/runtime/nodes/node-channel-writer.service';
import type { SessionRegistry } from '@sheavly/runtime/sessions/sessions.service';
import type { TaskRegistry } from '@sheavly/runtime/tasks/tasks.service';
import { ChildRunningError, ScopeLimitError } from '../errors/scopes.errors.js';
import { runChildLoop } from './child-run.helper.js';
import { requireOpenSession } from './open-session.helper.js';
import { MAX_SCOPE_CHILDREN } from './run-services.constants.js';
import type { RunLoop } from './run-services.types.js';
import type { ScopeGuard } from './scope-guard.service.js';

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
  /** The children with a `runChild` in flight: a second run on one is refused. */
  readonly #running = new Set<SessionId>();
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
  }) {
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

    this.#requireRoom();

    const child = this.#registry.startChild({ parentId, startedByCall, title });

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

    if (this.#running.has(child.id)) throw new ChildRunningError({ sessionId: child.id });

    this.#running.add(child.id);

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
      this.#running.delete(child.id);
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
   * Refuses a new child when the scope holds `MAX_SCOPE_CHILDREN` already. A child released
   * elsewhere (the loop releases an ended sub-agent) is forgotten first, so it stops counting. A
   * sub-agent that stayed idle is not released by its delivery, so at the limit the oldest idle
   * ones are closed to make room, so many idle sub-agents never block a new one. The oldest is the
   * only rule for which to close; nothing weighs how useful an idle one still is. One with work in
   * hand is never closed: a run in flight, work running under it, or a task of it whose report has
   * not been delivered (closing it would lose the report, or cut off a run a message just started).
   */
  #requireRoom(): void {
    this.#forgetReleased();

    for (const id of [...this.#owned.keys()]) {
      if (this.#owned.size < MAX_SCOPE_CHILDREN) break;

      if (this.#closable(id) && this.#registry.closeAgent(id)) this.#forgetReleased();
    }

    if (this.#owned.size >= MAX_SCOPE_CHILDREN) {
      throw new ScopeLimitError({ limit: MAX_SCOPE_CHILDREN, what: 'sub-agents' });
    }
  }

  /**
   * Whether `id` is idle with nothing owed: no run in flight and no task still held for it or for
   * a session under it, since closing it closes them too and a report they owe would be lost.
   */
  #closable(id: SessionId): boolean {
    if (this.#registry.get(id)?.state !== 'idle' || this.#running.has(id)) return false;

    const members = this.#subtree(id);

    return !this.#tasks
      .list()
      .some((task) => task.agentSessionId !== undefined && members.has(task.agentSessionId));
  }

  /** `id` and every session started under it, at any depth. */
  #subtree(id: SessionId): Set<SessionId> {
    // The registry lists a parent before every session it started, so one pass finds them all.
    const members = new Set<SessionId>([id]);

    for (const session of this.#registry.list()) {
      if ('parentId' in session && members.has(session.parentId)) members.add(session.id);
    }

    return members;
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
