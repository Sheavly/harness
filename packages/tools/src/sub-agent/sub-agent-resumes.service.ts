import type { SessionId } from '@sheavly/protocol/session/session.types';
import type { ResumableAgent } from './sub-agent.types.js';

/**
 * The sub-agents of one conversation that can be continued, by session id. `start_agent` adds one
 * when it starts a sub-agent; `control` reads it to continue an idle one. An entry holds the
 * sub-agent's history, so one whose session was closed is dropped (`forget`), and any whose session
 * was released otherwise (`forgetReleased`), instead of kept for good.
 */
export class AgentResumes {
  readonly #agents = new Map<SessionId, ResumableAgent>();

  remember(params: { id: SessionId; agent: ResumableAgent }): void {
    this.#agents.set(params.id, params.agent);
  }

  get(id: SessionId): ResumableAgent | undefined {
    return this.#agents.get(id);
  }

  /** Drops the entry of a sub-agent that was closed, with the history it holds. */
  forget(id: SessionId): void {
    this.#agents.delete(id);
  }

  /** Drops every entry whose session `isReleased` says is gone. */
  forgetReleased(isReleased: (id: SessionId) => boolean): void {
    for (const id of this.#agents.keys()) {
      if (isReleased(id)) this.#agents.delete(id);
    }
  }
}
