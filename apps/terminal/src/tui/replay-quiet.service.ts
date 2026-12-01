import type { Quiet } from '../chat/chat.types.js';
import type { TerminalBell } from '../bell/bell.service.js';

/**
 * What the screen turns off while a replay is drawn: the bell, and the refresh of the status that
 * each run's end asks for (`replaying` tells a callback to skip it). When the replay is over the
 * bell listens again and the status is refreshed once.
 */
export class ReplayQuiet implements Quiet {
  readonly #bell: Pick<TerminalBell, 'silence' | 'listen'>;
  readonly #refresh: () => void;
  #replaying = false;

  constructor(params: { bell: Pick<TerminalBell, 'silence' | 'listen'>; refresh: () => void }) {
    this.#bell = params.bell;
    this.#refresh = params.refresh;
  }

  /** Whether the replay is being drawn now. */
  get replaying(): boolean {
    return this.#replaying;
  }

  begin(): void {
    this.#replaying = true;
    this.#bell.silence();
  }

  end(): void {
    this.#replaying = false;
    this.#bell.listen();
    this.#refresh();
  }
}
