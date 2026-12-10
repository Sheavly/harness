import type { SessionId, SessionRef } from '@sheavly/protocol/session/session.types';

/**
 * The sub-agents a reopened conversation went on with, idle, which nobody owns yet: whoever runs
 * sub-agents claims them once (`take`), so two claimers never own the same one.
 */
export class RestoredAgents {
  #waiting: SessionRef[];
  readonly #idleSince = new Map<SessionId, number>();

  /**
   * `agents` come parents first, as they were put back. `idleSince` is the stored time each had
   * been idle since (`StoredLog.idleSince`); only the ones in `agents` keep one.
   */
  constructor(params: {
    agents?: readonly SessionRef[];
    idleSince?: ReadonlyMap<SessionId, number> | undefined;
  }) {
    this.#waiting = [...(params.agents ?? [])];

    for (const { id } of this.#waiting) {
      const since = params.idleSince?.get(id);

      if (since !== undefined) this.#idleSince.set(id, since);
    }
  }

  /**
   * Since when a restored sub-agent had been idle, as stored; none for any other session or one
   * with no stored time. Not consumed by `take`.
   */
  idleSince(id: SessionId): number | undefined {
    return this.#idleSince.get(id);
  }

  /**
   * Claims the unclaimed sub-agents, parents first, and the next call no longer finds them. With
   * `accept`, only the ones it returns true for are claimed, asked in that order (so it may rely on
   * a parent it accepted a moment ago); the rest stay unclaimed for a later call.
   */
  take(accept?: (agent: SessionRef) => boolean): SessionRef[] {
    if (!accept) {
      const everything = this.#waiting;

      this.#waiting = [];

      return everything;
    }

    const taken: SessionRef[] = [];
    const left: SessionRef[] = [];

    for (const agent of this.#waiting) (accept(agent) ? taken : left).push(agent);

    this.#waiting = left;

    return taken;
  }
}
