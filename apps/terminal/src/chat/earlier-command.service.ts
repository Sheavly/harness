import type { Renderer } from '../render/render.service.js';
import type { EarlierHistory } from './earlier-history.service.js';

/**
 * `/earlier`: draws the next page of what the chat's replay left out (`EarlierHistory`, which a
 * replay of a cut history hands over with `offer`) and says how much is still before it, which is
 * what `run` answers for the chat to print after the page. Refused while a run goes: the page is
 * drawn as the replay was, into the transcript, and a reply being streamed would be cut by it. A
 * history with nothing before it, or none offered, says so.
 */
export class EarlierCommand {
  readonly #renderer: Renderer;
  #history: EarlierHistory | undefined;

  constructor(renderer: Renderer) {
    this.#renderer = renderer;
  }

  /** Makes what a replay left out loadable with `/earlier`; none takes back what an earlier replay offered. */
  offer(history: EarlierHistory | undefined): void {
    this.#history = history;
  }

  /** Draws the next page and answers the line under it; a refusal or a failed page is the answer or the throw. */
  async run(running: boolean): Promise<string> {
    const history = this.#history;

    if (!history || history.remaining === 0) return 'There is no earlier history to load.';

    if (running) {
      return 'A run is going: /earlier draws into the transcript, so wait until it ends.';
    }

    const before = history.remaining;
    const items = await history.next();

    // An attach that came while the page was read has a history of its own: this page is of the old one.
    if (this.#history !== history) {
      return 'The history was replaced while that page was read: /earlier again.';
    }

    for (const item of items) this.#renderer.item(item);

    const left = history.remaining;
    const more =
      left > 0 ? `${String(left)} earlier left, /earlier loads more` : 'that is the start';

    return `── ${String(before - left)} earlier entries shown above (${more}) ──`;
  }
}
