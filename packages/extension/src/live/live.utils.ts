import {
  MAX_LIVE_FRAMES_PER_SECOND,
  MAX_LIVE_STREAMS,
} from '@sheavly/protocol/live/live.constants';
import { ExtensionLiveError } from '../errors/live.errors.js';
import type { ExtensionManifest } from '../manifest/manifest.types.js';
import { callListenerSafely } from '../ui/listener-call.utils.js';
import { LIVE_RATE_WINDOW_MS } from './live.constants.js';
import type {
  ExtensionLive,
  ExtensionLiveOption,
  ExtensionLiveSink,
  ExtensionLiveStream,
  LiveCapability,
  LiveFailure,
  LivePushParams,
  LivePushResult,
} from './live.types.js';
import { checkedFrame } from './live-frame-check.utils.js';

/** Where the capability is in its life: it starts idle, is armed once, and is disarmed for good. */
type State = 'idle' | 'armed' | 'disarmed';

/**
 * What every extension of one host shares: the streams open now, the next sequence number of each
 * name, and the monotonic times the frames of each name passed in the last second. All three are
 * keyed by a declared stream name, so they are bounded by what manifests declare, and none is reset
 * when a stream is closed or opened again: the rate limit belongs to the stream, not to a handle.
 */
type Shared = {
  open: Set<string>;
  seqs: Map<string, number>;
  windows: Map<string, number[]>;
};

/**
 * Tells the sink something, on the caller's turn, and never lets it fail the caller: a sink that
 * throws, or returns a promise that rejects, is reported, and nothing is rethrown.
 */
function tellSink(params: {
  option: ExtensionLiveOption;
  call: (sink: ExtensionLiveSink) => unknown;
}) {
  const { option, call } = params;

  callListenerSafely({
    listener: () => call(option.sink),
    value: undefined,
    report: option.report,
  });
}

/**
 * The `context.live` of one extension, held to its manifest's `ui.streams` like `createUi` is held
 * to its views. Nothing opens until `arm` and nothing after `disarm`, which closes what is open.
 * Every `push` is checked before anything is forwarded (see `checkedFrame`), takes a sequence
 * number, and passes only while fewer than `MAX_LIVE_FRAMES_PER_SECOND` frames of that stream
 * (whichever handle sent them) passed in the last second of the injected MONOTONIC clock, else it
 * is dropped and counted. The sink gets the
 * stream's own namespaced name from the manifest, the host's wall-clock time as `at`, and the copy
 * of the bytes that was checked.
 */
function createLiveCapability(params: {
  manifest: ExtensionManifest;
  option: ExtensionLiveOption | undefined;
  shared: Shared;
}): LiveCapability {
  const { manifest, option, shared } = params;
  const extension = manifest.name;
  const declared = new Set(manifest.ui.streams);
  const closers = new Set<() => void>();
  let state: State = 'idle';

  function refuse(failure: LiveFailure) {
    return new ExtensionLiveError({ extension, failure });
  }

  /** The option while the capability is usable, else the refusal that says why not. */
  function ready(): ExtensionLiveOption {
    if (state === 'idle') throw refuse('not-activated');

    if (state === 'disarmed') throw refuse('deactivated');

    if (option === undefined) throw refuse('no-sink');

    return option;
  }

  /**
   * Counts the frame and says whether the rate of stream `name` lets it pass now. The window is the
   * conversation's, by name: a stream closed and opened again keeps it, so cycling a handle
   * cannot start a second without a limit. Times older than a second are pruned on every call.
   */
  function passes(params: { name: string; now: number }): boolean {
    const { name, now } = params;
    const passed = shared.windows.get(name) ?? [];

    while (passed.length > 0 && now - (passed[0] ?? now) >= LIVE_RATE_WINDOW_MS) passed.shift();

    shared.windows.set(name, passed);

    if (passed.length >= MAX_LIVE_FRAMES_PER_SECOND) return false;

    passed.push(now);

    return true;
  }

  function openStream(name: string): ExtensionLiveStream {
    const live = ready();
    let closed = false;
    let dropped = 0;

    function close(): void {
      if (closed) return;

      closed = true;
      closers.delete(close);
      shared.open.delete(name);
      tellSink({ option: live, call: (sink) => sink.close(name) });
    }

    function push(frame: LivePushParams): LivePushResult {
      const current = ready();

      if (closed) throw refuse('closed');

      const checked = checkedFrame({ authored: frame, extension });

      if (!checked.ok) {
        throw new ExtensionLiveError({
          extension,
          failure: 'invalid-frame',
          problem: checked.problem,
        });
      }

      const seq = shared.seqs.get(name) ?? 0;

      shared.seqs.set(name, seq + 1);

      // The rate counts on a clock that never goes back, so a step of the wall clock (NTP, a
      // resume, a change by hand) can neither drop every frame nor let a flood through.
      if (!passes({ name, now: current.monotonic() })) {
        dropped += 1;

        return 'dropped';
      }

      // The host's own copy, made and checked in `checkedFrame`: what is sent is what was judged.
      const { mediaType, width, height, bytes } = checked.value;
      const at = current.now();

      tellSink({
        option: current,
        call: (target) => target.frame({ stream: name, seq, mediaType, width, height, at, bytes }),
      });

      return 'sent';
    }

    closers.add(close);
    shared.open.add(name);
    tellSink({ option: live, call: (sink) => sink.open(name) });

    return Object.freeze({ push, dropped: () => dropped, close });
  }

  const api: ExtensionLive = {
    frames: (name) => {
      ready();

      if (typeof name !== 'string' || !declared.has(name)) throw refuse('undeclared');

      if (shared.open.has(name)) throw refuse('already-open');

      if (shared.open.size >= MAX_LIVE_STREAMS) throw refuse('budget-exceeded');

      return openStream(name);
    },
  };

  return {
    live: Object.freeze(api),
    arm: () => {
      if (state === 'idle') state = 'armed';
    },
    disarm: () => {
      state = 'disarmed';

      for (const close of [...closers]) close();
    },
  };
}

/**
 * The live capability of every extension and the switches around its life, by extension name: what
 * `ExtensionCapabilities` composes beside `emit` and `ui`. The streams open and the sequence
 * numbers are shared by the extensions of the host, so the cap of open streams holds for the
 * conversation, not for one extension.
 */
export function createExtensionLives(options: { live?: ExtensionLiveOption | undefined }) {
  const byExtension = new Map<string, LiveCapability>();
  const shared: Shared = { open: new Set(), seqs: new Map(), windows: new Map() };

  return {
    create(manifest: ExtensionManifest): ExtensionLive {
      const capability = createLiveCapability({ manifest, option: options.live, shared });

      byExtension.set(manifest.name, capability);

      return capability.live;
    },
    arm(extension: string): void {
      byExtension.get(extension)?.arm();
    },
    disarm(extension: string): void {
      byExtension.get(extension)?.disarm();
    },
    disarmAll(): void {
      for (const capability of byExtension.values()) capability.disarm();
    },
  };
}
