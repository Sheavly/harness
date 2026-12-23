import type { LiveFrameHeader } from '@sheavly/protocol/live/live.types';
import type { MediaComponent } from '@sheavly/protocol/view/media.types';
import type { ViewOwner } from '@sheavly/protocol/views/views.types';

/** The source of a `media` component: a stream an extension declared and pushes frames to. */
export type FramesSource = MediaComponent['source'];

/**
 * One frame the runtime accepted: the header it parsed (its stream is the one asked for, its media
 * type is in the allow-list, its size is within the protocol's caps) and an owned copy of the
 * payload. It is decoded once and shared, frozen, by every component that follows the stream, so a
 * UI that draws it MUST NOT write to `bytes`. The bytes are still the extension's claim of an
 * image: the runtime never builds a `data:` or `blob:` URL from them, and whoever draws them
 * checks the media type against the allow-list and the first bytes again, and bounds the decoded
 * size, before it hands them to a decoder.
 */
export type MediaFrame = Readonly<LiveFrameHeader> & { readonly bytes: Uint8Array };

/**
 * Where a followed stream stands. `idle`: nobody follows it. `live`: it is being read. `ended`:
 * the stream finished and the last frame is kept. `failed`: it threw and the last frame is kept.
 * `unavailable`: it cannot be followed here (no port, a stream the view does not own, too many
 * streams).
 */
export type FrameStatus = 'idle' | 'live' | 'ended' | 'failed' | 'unavailable';

/**
 * The newest frame of a stream at one moment, if there is one: only that one is ever held (a
 * newer frame replaces it, an older one is dropped). The object is the same one until the stream
 * changes, so it is a store snapshot; `version` changes with it.
 */
export type FrameSnapshot = {
  status: FrameStatus;
  frame: MediaFrame | undefined;
  version: number;
};

/**
 * What to follow: a stream and the owner of the view that binds it. An extension's view may follow
 * a stream in its own namespace only (`<extension>.<name>`), and a harness view none.
 */
export type FrameParams = { stream: string; owner: ViewOwner };

/** The frame streams of one runtime. */
export type FrameSources = {
  /**
   * Starts following the stream (once for all the subscribers that ask for it) and calls `listener`
   * when its snapshot changes, at most once for each turn of the event loop however many frames
   * came. The last unsubscribe stops the stream and drops its frame. Never throws; a stream that
   * cannot be followed is `unavailable` and never calls the listener.
   */
  subscribe(params: { params: FrameParams; listener: () => void }): () => void;
  /** The newest frame now; an `idle` snapshot with no frame while nobody follows. */
  snapshot(params: FrameParams): FrameSnapshot;
};

/** What reading one frame of the port came to: the frame, or why there is none. */
export type DecodeResult =
  { ok: true; frame: MediaFrame } | { ok: false; unreadable?: { thrown: unknown } };
