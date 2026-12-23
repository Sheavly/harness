import { MAX_MEDIA_RATE } from '@sheavly/protocol/view/media.constants';
import type {
  MediaComponent,
  MediaInputBatch,
  MediaInputKind,
} from '@sheavly/protocol/view/media.types';
import type { ViewOwner, ViewRecord } from '@sheavly/protocol/views/views.types';
import { IDLE_FRAME_SNAPSHOT } from '../frames/frames.constants.js';
import { KEYBOARD_INPUT_KINDS } from './media.constants.js';
import type {
  CaptureResult,
  MediaSession,
  MediaSessionDeps,
  MediaSnapshot,
  SendResult,
} from './media.types.js';
import { MediaBatcher } from './media-batcher.service.js';
import { copiedRecord, readInput } from './media-input.utils.js';
import { sendBatch } from './media-send.utils.js';
import { mediaOf } from './media-spec.utils.js';

/**
 * What input was promised under: the action it goes to (with its payload), the events offered, the
 * stream and the owner. Two components with the same signature take the same input to the same
 * place; a revision that changes it is not the one a capture was made under.
 */
function signatureOf(params: { media: MediaComponent; owner: ViewOwner }): string {
  const { media, owner } = params;

  return JSON.stringify([media.input?.action, media.input?.events, media.source.stream, owner]);
}

function isKeyboard(kind: MediaInputKind): boolean {
  return (KEYBOARD_INPUT_KINDS as readonly string[]).includes(kind);
}

/**
 * One mounted media component. It follows the component's frames while it lives and decides what
 * the user's input may do:
 *
 * - **Capture** starts only from the user's gesture (`capture` refuses what a script made), and
 *   Escape in any spelling ends it and is never queued, captured or not.
 * - A **key or text** event is accepted only while captured; pointer and wheel events follow the
 *   pointer and need none. A kind the component did not declare is never accepted.
 * - What is accepted is batched (`MediaBatcher`) and sent to the component's action as its view's
 *   owner, never to anything the component says.
 * - The session reads the component from the held view for every event, so a component that was
 *   patched out, a view that was removed and a session that was disposed accept nothing, and no
 *   frame reaches a listener after it ends.
 *
 * It never throws: a refusal is a value, a failing port is counted and a throwing listener is
 * reported.
 */
export class MediaSessionService implements MediaSession {
  readonly #deps: MediaSessionDeps;
  readonly #owner: ViewOwner;
  readonly #stream: string;
  readonly #batcher: MediaBatcher;
  readonly #stopFrames: () => void;
  readonly #controller = new AbortController();
  readonly #listeners = new Set<{ listener: () => void }>();
  #held: { record: ViewRecord; media: MediaComponent | undefined } | undefined;
  /** What input was promised under when it was last read (`signatureOf`). */
  #signature: string;
  #snapshot: MediaSnapshot | undefined;
  #captured = false;
  #closed = false;
  #version = 0;

  /**
   * Starts a session for the media component the view holds; the caller has checked it is there
   * (`mediaOf`), and `record` is the held view it was found in.
   */
  constructor(params: { deps: MediaSessionDeps; record: ViewRecord; media: MediaComponent }) {
    const { deps, record, media } = params;

    this.#deps = deps;
    this.#owner = record.owner;
    this.#stream = media.source.stream;
    this.#held = { record, media };
    this.#signature = signatureOf({ media, owner: record.owner });
    this.#batcher = new MediaBatcher({
      timers: deps.timers,
      maxRate: () => this.#current()?.input?.maxRate ?? MAX_MEDIA_RATE,
      send: (batch, signal) => this.#deliver({ batch, signal }),
      onThrow: (thrown) => {
        // A send that threw or never settled: counted as a failed action and reported.
        deps.count('failed');
        deps.onThrow({ kind: 'errors', thrown });
      },
    });
    this.#stopFrames = deps.frames.subscribe({
      params: this.#followParams(),
      listener: () => this.#changed(),
    });
  }

  subscribe(listener: () => void): () => void {
    const entry = { listener };

    if (!this.#closed) this.#listeners.add(entry);

    return () => {
      this.#listeners.delete(entry);
    };
  }

  snapshot(): MediaSnapshot {
    this.#snapshot ??= {
      frame: this.#closed ? IDLE_FRAME_SNAPSHOT : this.#deps.frames.snapshot(this.#followParams()),
      captured: this.#captured,
      closed: this.#closed,
      accepts: this.#accepts(),
      version: this.#version,
    };

    return this.#snapshot;
  }

  capture(params: unknown): CaptureResult {
    if (this.#closed) return { ok: false, reason: 'closed' };

    const gesture = copiedRecord(params);

    if (!gesture.ok) {
      this.#reportThrown(gesture.thrown);

      return { ok: false, reason: 'untrusted' };
    }

    const { via, trusted } = gesture.record;

    // `trusted` is the UI's word for the event (`isTrusted`) and must be the boolean `true`: a
    // string or a number is not it. `via` is a closed set; anything else is not the user's gesture.
    if (trusted !== true || (via !== 'click' && via !== 'Enter')) {
      return { ok: false, reason: 'untrusted' };
    }

    if (!this.#accepts().some(isKeyboard)) return { ok: false, reason: 'no_keyboard' };

    this.#captured = true;
    this.#changed();

    return { ok: true };
  }

  release(): void {
    if (!this.#captured) return;

    this.#captured = false;
    this.#changed();
    this.#batcher.flushSoon();
  }

  send(params: unknown): SendResult {
    if (this.#closed) return { ok: false, reason: 'closed' };

    const media = this.#current();

    if (media === undefined) {
      this.dispose();

      return { ok: false, reason: 'closed' };
    }

    const read = readInput(params);

    // Escape is judged before anything else, captured or not: it releases and goes nowhere.
    if (!read.ok) {
      if (read.reason === 'escape') this.release();

      this.#reportThrown(read.thrown);

      return { ok: false, reason: read.reason };
    }

    const { input } = read;

    if (!this.#accepts().includes(input.t)) return { ok: false, reason: 'not_offered' };

    if (isKeyboard(input.t) && !this.#captured) return { ok: false, reason: 'not_captured' };

    this.#batcher.push(input);

    return { ok: true };
  }

  dispose(): void {
    if (this.#closed) return;

    this.#closed = true;
    this.#captured = false;
    this.#batcher.close();
    this.#stopFrames();
    this.#controller.abort();
    this.#changed();
    this.#listeners.clear();
    this.#deps.onEnd();
  }

  /**
   * The held view changed: the session ends when the component is gone or binds another stream,
   * and otherwise takes what the component now declares (a capture is released when the keyboard
   * is no longer offered).
   */
  refresh(): void {
    if (this.#closed) return;

    const media = this.#current();

    // Gone, or bound to another stream: the UI mounts again from the view as it is now.
    if (media?.source.stream !== this.#stream) {
      this.dispose();

      return;
    }

    this.#releaseOnChange(media);
    this.#changed();
  }

  /**
   * A revision that changes where input goes (the action, its payload), what it may hold (the
   * events offered) or whose it is (the owner) is a different promise from the one the user
   * captured under: the capture is released and what was queued under the old one is dropped, so
   * a key typed before the swap is never sent to the new action.
   */
  #releaseOnChange(media: MediaComponent): void {
    const next = signatureOf({ media, owner: this.#owner });

    if (next === this.#signature) return;

    this.#signature = next;
    this.#captured = false;
    this.#batcher.clear();
  }

  /** The component as the held view has it now, read again only when the view's record changed. */
  #current(): MediaComponent | undefined {
    const record = this.#deps.recordOf(this.#deps.view);

    if (record === undefined) return undefined;

    if (this.#held?.record !== record) {
      this.#held = { record, media: mediaOf({ root: record.root, id: this.#deps.id }) };
    }

    return this.#held.media;
  }

  /** The kinds of input that can be sent: what the component declares, if there is anywhere to send it. */
  #accepts(): readonly MediaInputKind[] {
    const media = this.#current();

    if (!media?.input || media.id === undefined) return [];

    if (this.#owner.by !== 'extension' || this.#deps.port === undefined) return [];

    // A stream this owner may not follow (another extension's, or the harness's) is no picture to
    // type into: nothing is offered, whatever the component says.
    if (this.#deps.frames.snapshot(this.#followParams()).status === 'unavailable') return [];

    return media.input.events;
  }

  #followParams() {
    return { stream: this.#stream, owner: this.#owner };
  }

  /** What reading the caller's object threw, if anything: counted, never shown, never rethrown. */
  #reportThrown(thrown: unknown): void {
    if (thrown !== undefined) this.#deps.onThrow({ kind: 'errors', thrown });
  }

  async #deliver(params: { batch: MediaInputBatch; signal: AbortSignal }): Promise<void> {
    const media = this.#current();

    if (this.#closed || media === undefined) return;

    const result = await sendBatch({
      batch: params.batch,
      media,
      owner: this.#owner,
      view: this.#deps.view.key,
      port: this.#deps.port,
      signal: AbortSignal.any([this.#controller.signal, params.signal]),
    });

    if (result.outcome === 'failed' && !this.#closed) this.#deps.count('failed');
  }

  #changed(): void {
    this.#version += 1;
    this.#snapshot = undefined;

    for (const entry of [...this.#listeners]) {
      if (!this.#listeners.has(entry)) continue;

      try {
        entry.listener();
      } catch (caughtError) {
        this.#deps.onThrow({ kind: 'listenerErrors', thrown: caughtError });
      }
    }
  }
}
