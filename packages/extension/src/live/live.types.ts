import type { LIVE_MEDIA_TYPES } from '@sheavly/protocol/live/live.constants';

/** A media type a live frame may carry: JPEG, PNG or WebP. */
export type LiveMediaType = (typeof LIVE_MEDIA_TYPES)[number];

/**
 * What `push` takes: the image and what the author says it is. Only these four members are read,
 * and the host checks every one before anything leaves it; the stream's name, the sequence number
 * and the time are the host's.
 */
export type LivePushParams = {
  /**
   * The encoded image, 1 byte to 2 MiB, a `Uint8Array` over an `ArrayBuffer` (a `Buffer` is one; a
   * `SharedArrayBuffer`-backed view, a proxy and an array-like are not). The host copies it first
   * and judges the copy, so the author may reuse the buffer at once.
   */
  bytes: Uint8Array;
  /** The type the bytes claim; the host checks their first bytes against it. */
  mediaType: LiveMediaType;
  /** The pixels the image is wide, a whole number from 1 to 16,384. */
  width: number;
  /** The pixels the image is tall, a whole number from 1 to 16,384. */
  height: number;
};

/**
 * What `push` did with a frame the host accepted: `sent` it on, or `dropped` it because the stream
 * already passed its frames for this second. A dropped frame is counted by `dropped()`; the author
 * pushes the next one, or the same again, when it still matters.
 */
export type LivePushResult = 'sent' | 'dropped';

/** One open stream of live frames. After `close` (or when the host stops the extension) `push` is refused. */
export type ExtensionLiveStream = {
  /** Checks the frame and passes it on; throws an `ExtensionLiveError` for a frame it refuses. */
  push(params: LivePushParams): LivePushResult;
  /** How many frames the rate limit has dropped on this stream. */
  dropped(): number;
  /** Ends the stream and frees its slot; closing twice does nothing. */
  close(): void;
};

/** What `context.live` offers an extension, held to its manifest's `ui.streams`. */
export type ExtensionLive = {
  /**
   * Opens the stream `name`, which must be one of the manifest's `ui.streams`. At most four
   * streams are open in a conversation (all extensions together), a stream is open once at a time,
   * and nothing is stored: a frame is shown to whoever follows when it is pushed, or not at all.
   * Refused with an `ExtensionLiveError`.
   */
  frames(name: string): ExtensionLiveStream;
};

/** One frame the host checked: what the sink receives. `bytes` is the host's own copy. */
export type ExtensionLiveFrame = {
  /** The namespaced name of the stream, from the manifest, never from the author's call. */
  stream: string;
  /** Counts the frames pushed on this stream, dropped ones included, so a gap says some were. */
  seq: number;
  mediaType: LiveMediaType;
  width: number;
  height: number;
  /** When the host took the frame, by the host's WALL clock (the app's `now`): never from the extension. */
  at: number;
  bytes: Uint8Array;
};

/**
 * Where the host sends the frames of a conversation, once checked: the app routes them to its
 * live hub. Not a service, so an extension cannot reach it. Every call is made on the turn of the
 * extension's own call, and what it throws, or the promise it returns rejecting, is reported and
 * never reaches the extension.
 */
export type ExtensionLiveSink = {
  /** A stream was opened. */
  open(stream: string): void;
  /** A frame passed the checks. */
  frame(frame: ExtensionLiveFrame): void;
  /** A stream was closed, by its extension or because the host stopped it. */
  close(stream: string): void;
};

/**
 * What the app supplies as `ExtensionHostOptions.live`: the sink, where to tell what it did wrong
 * (required with it, so an app that gives one cannot forget the other) and two clocks, in
 * milliseconds: `now`, the wall clock, which stamps each frame's `at`, and `monotonic`, which never
 * goes back and which the frame rate counts on, so a step of the wall clock changes neither.
 */
export type ExtensionLiveOption = {
  sink: ExtensionLiveSink;
  report: (error: unknown) => unknown;
  now: () => number;
  monotonic: () => number;
};

/** Why a `context.live` call was refused. */
export type LiveFailure =
  | 'not-activated'
  | 'deactivated'
  | 'no-sink'
  | 'undeclared'
  | 'already-open'
  | 'budget-exceeded'
  | 'closed'
  | 'invalid-frame';

/** What is wrong with a frame refused as `invalid-frame`; never a value the author wrote. */
export type LiveProblem =
  | 'unreadable'
  | 'unknown_field'
  | 'not_bytes'
  | 'media_type'
  | 'media_mismatch'
  | 'empty'
  | 'too_large'
  | 'bad_width'
  | 'bad_height';

/** The answer of a check: the frame as the host will trust it (its bytes the host's own copy, the one that was checked), or what is wrong. */
export type CheckedFrame =
  { ok: true; value: LivePushParams } | { ok: false; problem: LiveProblem };

/** The live capability the host builds for one extension, and the switches it flips around its life. */
export type LiveCapability = {
  live: ExtensionLive;
  /** Lets `live` work: the host calls it once the extension's contributions passed the manifest check. */
  arm: () => void;
  /** Closes every open stream of the extension and ends the capability for good; calling it again does nothing. */
  disarm: () => void;
};
