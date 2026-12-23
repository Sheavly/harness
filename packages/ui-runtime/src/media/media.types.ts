import type { MediaInput, MediaInputKind } from '@sheavly/protocol/view/media.types';
import type { ComponentId } from '@sheavly/protocol/view/view.types';
import type { ViewRecord } from '@sheavly/protocol/views/views.types';
import type { ActionPort } from '../action/action.types.js';
import type { FrameSnapshot, FrameSources } from '../frames/frames.types.js';
import type { LiveThrow } from '../live/live.types.js';
import type { ViewRef } from '../runtime/runtime.types.js';

/**
 * The time a media session works with, so the runtime reads no clock of its own and a test drives
 * it: `now` is a MONOTONIC reading in milliseconds (never the wall clock, which can step back) and
 * `after` runs a function once after a delay and returns the function that cancels it.
 */
export type MediaTimers = {
  now(): number;
  after(ms: number, run: () => void): () => void;
};

/**
 * What reading one untrusted input event came to: the event of the wire, or why it is none.
 * `thrown` is what reading the caller's object threw (a getter that throws, a proxy that does),
 * for the caller to report and never to show.
 */
export type ReadInput =
  { ok: true; input: MediaInput } | { ok: false; reason: 'invalid' | 'escape'; thrown?: unknown };

/**
 * What a caller's object came to once copied: a plain copy read ONCE, which is the only thing
 * checked and the only thing used afterwards, or what reading it threw.
 */
export type CopiedRecord =
  { ok: true; record: Record<string, unknown> } | { ok: false; thrown?: unknown };

/** What offering one event to the batcher came to. */
export type PushOutcome = 'queued' | 'coalesced' | 'dropped';

/**
 * What sending one batch came to: it `sent`, it was `refused` before anything left (no port, a
 * view of the harness, a component with no id or no input, a batch the wire would refuse), or the
 * port `failed` with what it threw, which the caller reports and never shows.
 */
export type BatchOutcome =
  { outcome: 'sent' } | { outcome: 'refused' } | { outcome: 'failed'; thrown: unknown };

/**
 * Why an input event went nowhere. `closed`: the component is unmounted, gone from its view or
 * its view is. `invalid`: not an input event of the wire (a position outside the frame, NaN, a
 * key too long). `escape`: Escape in any spelling, which releases the capture and is never
 * forwarded. `not_offered`: a kind the component did not declare it forwards. `not_captured`: a key
 * or text event while the user has not captured the component.
 */
export type SendRefusal = 'closed' | 'invalid' | 'escape' | 'not_offered' | 'not_captured';

/** What an input event came to; it never throws. */
export type SendResult = { ok: true } | { ok: false; reason: SendRefusal };

/**
 * Why a capture did not start. `closed`: the session is over. `untrusted`: the gesture was not
 * the user's (a script's event). `no_keyboard`: the component forwards no key or text input, so
 * there is nothing to capture for.
 */
export type CaptureRefusal = 'closed' | 'untrusted' | 'no_keyboard';

export type CaptureResult = { ok: true } | { ok: false; reason: CaptureRefusal };

/**
 * What a UI draws of a mounted media component: the newest frame of its stream, whether the user
 * has captured it (the UI shows the capture indicator while it is, and suspends its own shortcuts),
 * the kinds of input it forwards (empty when nothing can be sent: no port, no id, a harness view)
 * and whether the session is over. The same object until something changes.
 */
export type MediaSnapshot = {
  frame: FrameSnapshot;
  captured: boolean;
  closed: boolean;
  accepts: readonly MediaInputKind[];
  version: number;
};

/**
 * What a media session reads and tells its runtime: the held record of its view (the unresolved
 * root, where the media component still is), the frames, the action port, the timers and the
 * counters. Nothing here is a UI's: the runtime wires it.
 */
export type MediaSessionDeps = {
  view: ViewRef;
  id: ComponentId;
  recordOf: (ref: ViewRef) => ViewRecord | undefined;
  frames: FrameSources;
  port: ActionPort | undefined;
  timers: MediaTimers;
  count: (kind: 'refused' | 'failed') => void;
  onThrow: (report: LiveThrow) => void;
  /** Called once when the session ends, however it ends. */
  onEnd: () => void;
};

/** One mounted media component: its frames, its capture state and its input. */
export type MediaSession = {
  subscribe(listener: () => void): () => void;
  snapshot(): MediaSnapshot;
  /**
   * Captures the keyboard for the component. It starts from the user's own gesture: `via` is the
   * gesture (a click, or Enter on the focused component) and `trusted` is whether the UI's event
   * was the user's (`event.isTrusted` in a browser): a view cannot capture by itself, and an event
   * a script made is refused. `trusted` must be exactly `true` and `via` exactly `'click'` or
   * `'Enter'`; anything else (`'false'`, `1`, a missing argument) is `untrusted`. The argument is
   * read once into a copy, and a getter that throws is a refusal, never a throw. Escape releases it.
   */
  capture(params: { via: 'click' | 'Enter'; trusted: boolean }): CaptureResult;
  /** Releases the capture (a blur, a click outside); a no-op when it is not captured. */
  release(): void;
  /**
   * Offers one input event. `input` is untrusted and is parsed against the wire's own schema, so a
   * position outside 0 to 1 is `invalid`; `legacyCode` is a key event's `keyCode`, read only to
   * recognise Escape. Escape (in any spelling) releases the capture and goes nowhere; a key or
   * text event goes only while captured. What is accepted is batched and sent, at most `maxRate`
   * batches a second, with the moves of the pointer collapsed. The argument is read once into a
   * copy that is the only thing checked and used, so `send(undefined)` or an input with a getter
   * that throws or changes its answer is a refusal, never a throw.
   */
  send(params: { input: unknown; legacyCode?: unknown }): SendResult;
  /** Ends the session: nothing more is sent, the frames are let go and the listeners are told. */
  dispose(): void;
};

/** The media components mounted in a runtime. */
export type MediaSessions = {
  /**
   * Mounts the media component `id` of a held view, or `undefined` when the view does not hold it,
   * when this runtime's UI did not announce `media` (the view is degraded, so no input path may
   * exist), when the view's owner may not follow the stream the component names (another
   * extension's, or a harness view's), or when `MAX_MEDIA_SESSIONS` are mounted. The session ends
   * by itself when the view or the component goes, or when its stream changes; a UI disposes it
   * when the component unmounts. A revision that changes the input action, the events it offers
   * or its owner releases the capture and drops what was queued.
   */
  mount(params: { view: ViewRef; id: ComponentId }): MediaSession | undefined;
};
