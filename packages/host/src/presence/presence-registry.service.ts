import type { AttachedUiCapabilities } from '@sheavly/protocol/subscription/subscription.types';
import { callListenerSafely, reportSafely } from '@sheavly/extension/ui/listener-call.utils';
import type { Presence, PresenceListener } from '@sheavly/extension/ui/ui.types';
import { copiedPresence } from '@sheavly/extension/ui/ui-presence.utils';
import { PresenceRoundsExceededError } from '../errors/presence.errors.js';
import { MAX_PRESENCE_ROUNDS } from './presence.constants.js';
import { aggregatePresence } from './presence.utils.js';

/** One UI attached: what it said it draws, or nothing for a UI that draws the transcript only. */
type Attachment = { ui: AttachedUiCapabilities | undefined };

/** One listener, where its failures go, and the state it last heard (or was added at). */
type Listening = {
  listener: PresenceListener;
  report: (error: unknown) => unknown;
  heard: number;
};

/**
 * Which UIs follow one conversation's views channel, as one aggregate. A subscription that follows
 * the views channel attaches when it has opened and detaches when it closes, so a refused or
 * aborted request is never counted; the registry keeps what each said it draws and recomputes the
 * aggregate on each change. It is bounded by what the conversation serves at once (at most
 * `MAX_SUBSCRIPTION_CONNECTIONS` subscriptions), since only an open subscription is attached.
 * What it holds is the host's own: an extension reads it through `ExtensionPresenceSource`, and
 * never changes what a view holds by it.
 *
 * It is a claim, not a check: it counts what each subscription said and the connections the server
 * still holds open, and a client that died without a trace stays counted until the server notices.
 * Listeners run synchronously on the turn that attached or detached a UI, which is a subscribe
 * request: one that blocks stalls that request, and nothing here can stop it.
 */
export class PresenceRegistry {
  readonly #attached = new Set<Attachment>();
  readonly #listening = new Set<Listening>();
  #current: Presence = aggregatePresence([]);
  /** Counts the states the aggregate has been in, so a listener's last-heard state is a number. */
  #version = 0;
  #telling = false;

  /**
   * Counts a UI that says it draws `ui` (`undefined`: it follows the views channel and says
   * nothing, so it is transcript-only), and tells the listeners when the aggregate changes.
   * Returns the way to stop counting it, which is safe to call more than once.
   */
  attach(ui: AttachedUiCapabilities | undefined): () => void {
    const attachment: Attachment = { ui };

    this.#attached.add(attachment);
    this.#recompute();

    return () => {
      if (this.#attached.delete(attachment)) this.#recompute();
    };
  }

  /** The aggregate as it stands, as a copy no reader can change the registry through. */
  snapshot(): Presence {
    return copiedPresence(this.#current);
  }

  /**
   * Calls `listener` with the new aggregate each time it changes (not when it is added, and not
   * for a detach that already happened). A listener never fails the change that told it, nor the
   * other listeners: what it throws, or the promise it returns rejecting, is told to `report`
   * (which may throw, or be async and reject too: that is warned and goes no further), and
   * nothing is rethrown. When a listener attaches or detaches a UI inside its callback, the
   * listeners after it may never hear the state before the change (a newer state replaced it
   * before they were told): a listener may miss a state, never hears an older state after a newer
   * one, and always ends with the current one. Returns the way to stop, which is safe to call
   * twice.
   */
  onChange(params: {
    listener: PresenceListener;
    report: (error: unknown) => unknown;
  }): () => void {
    const entry: Listening = { ...params, heard: this.#version };

    this.#listening.add(entry);

    return () => {
      this.#listening.delete(entry);
    };
  }

  /**
   * Every attach and detach that took effect changes the aggregate (the count of subscribers at
   * least), so each makes a new state; one that did nothing (a second detach) never gets here.
   */
  #recompute(): void {
    this.#current = aggregatePresence([...this.#attached].map(({ ui }) => ui));
    this.#version += 1;
    this.#tellListeners();
  }

  /**
   * Tells each listener the state as it stands, once, in order, and again for each change a
   * listener makes while it is told, until every listener has heard the current state: the change
   * a listener makes in its callback is told by the loop already running (one call at a time), not
   * by a nested one that would hand some listener the newer state before the rest heard the
   * older. A listener is told only a state newer than the one it last heard. Past
   * `MAX_PRESENCE_ROUNDS` the listeners still behind are reported and left as they are.
   */
  #tellListeners(): void {
    if (this.#telling) return;

    this.#telling = true;

    try {
      for (let round = 0; round < MAX_PRESENCE_ROUNDS; round += 1) {
        if (!this.#tellOnce()) return;
      }

      this.#giveUp();
    } finally {
      this.#telling = false;
    }
  }

  /** One pass over the listeners; whether any was told. */
  #tellOnce(): boolean {
    let told = false;

    for (const entry of [...this.#listening]) {
      // One stopped by another listener meanwhile hears nothing more; one that has heard it, nothing twice.
      if (!this.#listening.has(entry) || entry.heard === this.#version) continue;

      entry.heard = this.#version;
      told = true;
      callListenerSafely({
        listener: entry.listener,
        value: copiedPresence(this.#current),
        report: entry.report,
      });
    }

    return told;
  }

  /** The listeners behind after the last round are told why, once each, and caught up as they are. */
  #giveUp(): void {
    for (const entry of [...this.#listening]) {
      if (entry.heard === this.#version) continue;

      entry.heard = this.#version;
      reportSafely({
        error: new PresenceRoundsExceededError({ rounds: MAX_PRESENCE_ROUNDS }),
        report: entry.report,
      });
    }
  }
}
