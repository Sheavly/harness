import type { ServerResponse } from 'node:http';
import type { SessionStore } from '../session/session.service.js';

type LiveStream = { sessionKey: string; response: ServerResponse };

/**
 * The event streams that are open, each tied to the session that opened it. A stream outlives its
 * request's check, so when its session ends (logout, the absolute limit, the gateway closing) the
 * stream has to be ended here: nothing else would stop it. The keys are held in memory only, as
 * long as their streams are open.
 */
export class LiveStreams {
  readonly #open = new Set<LiveStream>();

  /** Starts tracking a stream; it is forgotten when its response closes. */
  add(stream: LiveStream): void {
    this.#open.add(stream);
    stream.response.once('close', () => this.#open.delete(stream));
  }

  /** Ends every stream of one session. */
  endAllFor(params: { sessionKey: string }): void {
    for (const stream of this.#open) {
      if (stream.sessionKey === params.sessionKey) stream.response.destroy();
    }
  }

  /**
   * Ends the streams whose session is over, and counts the others as active: a session that holds a
   * stream open is in use, so only its absolute limit ends it.
   */
  endUnlessSessionLives(params: { store: SessionStore }): void {
    for (const stream of this.#open) {
      if (!params.store.authenticate({ sessionKey: stream.sessionKey })) stream.response.destroy();
    }
  }

  /** Ends every stream. */
  endAll(): void {
    for (const stream of this.#open) stream.response.destroy();
  }
}
