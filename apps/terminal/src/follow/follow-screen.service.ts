import { matchesKey } from '@earendil-works/pi-tui';
import type { ReactView } from '../react-screen/react-view.service.js';
import type { ReplySink } from '../render/render.types.js';
import type { TurnOutcome } from '../chat/chat.types.js';
import { TranscriptSink } from '../tui/transcript-sink.service.js';
import type { StatusInfo } from '../tui/tui.types.js';

/**
 * A followed sub-agent on the terminal's main screen: the text goes into the terminal's own
 * scrollback as the chat's does (`TranscriptSink`), with the status line under it. It owns one key
 * handler, and that handler knows two keys: Ctrl+C and Ctrl+D leave. Nothing else is read, and
 * nothing a key does reaches the conversation: the view is read-only, so there is no editor to type
 * in and no approval to answer.
 */
export class FollowScreen {
  readonly #view: ReactView;
  readonly #sink: TranscriptSink;
  readonly #left = Promise.withResolvers<undefined>();
  #info: StatusInfo;
  #started = false;
  #leaving = false;
  /** What drawing failed with, wrapped because the failure may be any value. */
  #failure: { error: unknown } | undefined;

  constructor(params: { view: ReactView; status: StatusInfo }) {
    this.#view = params.view;
    this.#info = params.status;
    this.#sink = new TranscriptSink(params.view);
    this.write = this.#sink.write;
    this.reply = this.#sink.reply;
    this.#view.addInputListener((data) => this.#key(data));
  }

  /** Where the agent's text goes: the `Renderer`'s `write`. */
  readonly write: (text: string) => void;

  /** Where the agent's reply goes, drawn as Markdown a block at a time: the `Renderer`'s `reply`. */
  readonly reply: ReplySink;

  /**
   * Resolves when the user asked to leave or the view ended, and rejects with what the view failed
   * with when it failed to draw. Safe to call at any time: a failure is held from the start, never
   * left unhandled.
   */
  get finished(): Promise<void> {
    return this.#left.promise.then(() => {
      if (this.#failure) throw this.#failure.error;
    });
  }

  /** Whether the screen was asked to end already: it must not be started after that. */
  get left(): boolean {
    return this.#leaving;
  }

  /** Starts drawing and reading keys. */
  start(): void {
    this.#view.start();
    this.#started = true;
    // Watched from the start: a draw failure is kept for `finished` and ends the wait with it.
    this.#view.finished.then(
      () => this.leave(),
      (caughtError: unknown) => {
        this.#failure = { error: caughtError };
        this.leave();
      },
    );
  }

  /**
   * Stops, leaving the terminal as it was; what was drawn stays in its scrollback. A screen that
   * never started, or already stopped, has nothing to restore.
   */
  stop(): void {
    if (!this.#started) return;
    this.#started = false;
    this.#sink.flush();
    this.#view.stop();
  }

  /** Asks the screen to end, as Ctrl+C does: a signal that ends the process uses it. */
  leave(): void {
    this.#leaving = true;
    this.#left.resolve(undefined);
  }

  /** Shows the agent's task as the user's message that starts its run. */
  echo(text: string): void {
    this.#sink.echo(text);
  }

  /** The message that was shown ended; the next row written closes it for the terminal. */
  endTurn(outcome: TurnOutcome): void {
    this.#sink.endTurn(outcome);
  }

  /** Shows a line the screen itself says, apart from the agent's text. */
  notice(text: string): void {
    this.#sink.notice(text);
  }

  /** Changes what the status line says. */
  setStatus(patch: Partial<StatusInfo>): void {
    this.#info = { ...this.#info, ...patch };
    this.#view.setStatus(this.#info);
    this.#view.requestRender();
  }

  /** A run the followed agent did not start for a message ended: a reply that ends it is closed. */
  endRun(): void {
    this.#sink.endRun();
  }

  /** Ctrl+C and Ctrl+D leave; any other key is left alone and goes nowhere. */
  #key(data: string): { consume: true } | undefined {
    if (!matchesKey(data, 'ctrl+c') && !matchesKey(data, 'ctrl+d')) return undefined;

    this.leave();

    return { consume: true };
  }
}
