import type { SessionRef } from '@sheavly/protocol/session/session.types';

/**
 * The sub-agents a reopened conversation went on with, idle, which nobody owns yet: whoever runs
 * sub-agents claims them once (`take`), so two claimers never own the same one.
 */
export class RestoredAgents {
  #waiting: SessionRef[];

  /** `agents` come parents first, as they were put back. */
  constructor(agents: readonly SessionRef[] = []) {
    this.#waiting = [...agents];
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
