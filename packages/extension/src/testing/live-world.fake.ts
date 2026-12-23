import { ExtensionLiveError } from '../errors/live.errors.js';
import { ExtensionHost } from '../host/extension-host.service.js';
import type {
  ExtensionLive,
  ExtensionLiveFrame,
  ExtensionLiveSink,
  LiveMediaType,
} from '../live/live.types.js';
import { fakeExtension } from './extension.fake.js';

const signal = new AbortController().signal;

/** Test-only: the first bytes of a file of `mediaType`, then `size - length` bytes of filler. */
export function imageBytes(params: { mediaType: LiveMediaType; size?: number }): Uint8Array {
  const heads: Record<LiveMediaType, number[]> = {
    'image/png': [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
    'image/jpeg': [0xff, 0xd8, 0xff, 0xe0],
    'image/webp': [0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50],
  };
  const head = heads[params.mediaType];
  const bytes = new Uint8Array(Math.max(params.size ?? head.length, head.length));

  bytes.set(head);

  return bytes;
}

/** A well-formed `push` argument for `mediaType`, with fields a test overrides. */
export function framePush(mediaType: LiveMediaType = 'image/png') {
  return { bytes: imageBytes({ mediaType }), mediaType, width: 4, height: 3 };
}

/** The `ExtensionLiveError` `call` throws; fails the test when it throws nothing or another error. */
export function liveRefusalOf(call: () => unknown): ExtensionLiveError {
  try {
    call();
  } catch (caughtError) {
    if (caughtError instanceof ExtensionLiveError) return caughtError;

    throw caughtError;
  }

  throw new Error('expected an ExtensionLiveError, but the call did not throw');
}

/** Test-only: a live world of one extension, `cam`, with its one stream `cam.view` open. */
export async function openLiveStream() {
  const world = await liveWorld({ extensions: [{ name: 'cam', streams: ['cam.view'] }] });

  return { world, stream: world.live('cam').frames('cam.view') };
}

/**
 * Test-only: extensions activated by a real `ExtensionHost` whose `live` option records what the
 * sink is told, on a clock the test drives, with each extension's `context.live` kept to call.
 * `sink` overrides what the recording sink does (to fail it); `none` gives the host no live option.
 */
export async function liveWorld(params: {
  extensions: readonly { name: string; streams: readonly string[] }[];
  sink?: Partial<ExtensionLiveSink>;
  report?: (error: unknown) => unknown;
  none?: boolean;
}) {
  const told: string[] = [];
  const frames: ExtensionLiveFrame[] = [];
  const reported: unknown[] = [];
  const captured = new Map<string, ExtensionLive>();
  // The wall clock stamps `at`; the monotonic one counts the rate. Both start apart so a test that
  // reads one for the other is wrong at once.
  const clocks = { wall: 1_000, monotonic: 50_000 };
  const sink: ExtensionLiveSink = {
    open: (stream) => told.push(`open ${stream}`),
    frame: (frame) => frames.push(frame),
    close: (stream) => told.push(`close ${stream}`),
    ...params.sink,
  };
  const host = new ExtensionHost({
    extensions: params.extensions.map(({ name, streams }) =>
      fakeExtension({
        name,
        ui: { streams: [...streams] },
        activate: (context) => {
          captured.set(name, context.live);

          return {};
        },
      }),
    ),
    ...(!params.none && {
      live: {
        sink,
        now: () => clocks.wall,
        monotonic: () => clocks.monotonic,
        report: params.report ?? ((error: unknown) => reported.push(error)),
      },
    }),
  });
  const result = await host.activate({ signal });

  if (result.failed.length > 0) {
    throw new Error('an extension of the live world failed to activate');
  }

  return {
    host,
    told,
    frames,
    reported,
    /** Time passes: both clocks move on by `ms`. */
    advance: (ms: number) => {
      clocks.wall += ms;
      clocks.monotonic += ms;
    },
    /** The wall clock is stepped by `ms` (negative: back) while no time passes: an NTP step, a resume. */
    stepWallClock: (ms: number) => {
      clocks.wall += ms;
    },
    /** The `context.live` of the extension `name`, which must be in the world. */
    live(name: string): ExtensionLive {
      const found = captured.get(name);

      if (!found) throw new Error(`no extension ${name} in the live world`);

      return found;
    },
  };
}
