import { now } from '@sheavly/core/clock/clock.helper';
import type { SessionId } from '@sheavly/protocol/session/session.types';
import type { SessionRegistry } from '@sheavly/runtime/sessions/sessions.service';
import type { SessionUpdate } from '@sheavly/runtime/sessions/sessions.types';
import { clampIdleSince } from './idle-since.utils.js';

/**
 * What the host knows of its idle sub-agents, one instance per `runServices` call, shared by every
 * extension's child-sessions scope: since when each sub-agent has been idle, and which have a
 * `runChild` in flight. Internal to the host; no extension sees it.
 *
 * The clock follows the registry's updates (idle sets it, a resume, an end or a release drops it).
 * A sub-agent idle when the instance is made is seeded: from the time the stored conversation says
 * it went idle when it was revived (`restoredIdleSince`), else from now, so one with no stored time
 * starts counting at the reopen. A stored time is kept within the agent's life: never after now,
 * never before it started (`clampIdleSince`). The main session is not tracked. There is no timer
 * here, and the subscription lives as long as the registry, so nothing needs stopping.
 *
 * Precondition: one instance per registry. The subscription is never removed, so a second instance
 * over the same registry would keep a second clock for good. `idleSince(id)` being undefined means
 * "not idle yet, or not tracked" (a main session, an unknown or a released id), never "idle since
 * the beginning": a policy built on it must skip such an agent. `session_started` is not handled
 * on purpose: a new sub-agent is running, and the clock starts at its first idle.
 */
export class IdleAgents {
  readonly #since = new Map<SessionId, number>();
  readonly #running = new Set<SessionId>();

  constructor(params: { registry: SessionRegistry }) {
    const { registry } = params;

    for (const session of registry.list()) {
      if (session.state !== 'idle' || !('parentId' in session)) continue;

      this.#since.set(
        session.id,
        clampIdleSince({
          stored: registry.restoredIdleSince(session.id),
          startedAt: session.startedAt,
          at: now(),
        }),
      );
    }

    registry.subscribe((update) => {
      this.#hear(update);
    });
  }

  /** Since when sub-agent `id` has been idle; undefined when it is not idle or not tracked. */
  idleSince(id: SessionId): number | undefined {
    return this.#since.get(id);
  }

  /** Records that a run is in flight on `id`: a second one is refused until `unmarkRunning`. */
  markRunning(id: SessionId): void {
    this.#running.add(id);
  }

  unmarkRunning(id: SessionId): void {
    this.#running.delete(id);
  }

  /** Whether a `runChild` is in flight on `id`. */
  isRunning(id: SessionId): boolean {
    return this.#running.has(id);
  }

  #hear(update: SessionUpdate): void {
    const { session } = update;

    if (!('parentId' in session)) return;

    switch (update.type) {
      case 'session_idle':
        this.#since.set(session.id, now());

        return;
      case 'session_resumed':
      case 'session_ended':
      case 'session_released':
        this.#since.delete(session.id);

        return;
      default:
        return;
    }
  }
}
