import { now } from '@sheavly/core/clock/clock.helper';
import type { ExtensionLiveOption } from '@sheavly/extension/live/live.types';
import type { Harness } from '@sheavly/host/host/host.types';

/**
 * What the extension host sends the live frames of this run's extensions to: the conversation's
 * frames hub, which gives each follower only the newest unread frame of a stream and stores
 * nothing, handed over as its sink and nothing more, so an extension pushes through its own
 * `context.live` and never holds the hub. `report` is where a failing sink is told (the run's
 * problem reporter, which cannot throw): it is required, so a wiring that forgets it does not
 * compile, and nothing the sink does is rethrown into an extension. A frame is stamped with the
 * app's wall clock (`now`); the frame rate is counted on the process's monotonic clock
 * (`performance.now`), which a step of the wall clock cannot move.
 */
export function liveSinkOf(params: {
  harness: Pick<Harness, 'live'>;
  report: (error: unknown) => void;
}): ExtensionLiveOption {
  return {
    sink: params.harness.live.sink,
    report: params.report,
    now,
    monotonic: () => performance.now(),
  };
}
