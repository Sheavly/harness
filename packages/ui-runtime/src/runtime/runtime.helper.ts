import type { ActionPort } from '../action/action.types.js';
import type { UiCapabilities, WidthClass } from '../catalogue/catalogue.types.js';
import type { SourcePort } from '../live/live.types.js';
import type { MediaTimers } from '../media/media.types.js';
import { DEFAULT_WIDTH_CLASS } from './runtime.constants.js';
import { UiRuntimeService } from './runtime.service.js';
import type { UiRuntime, ViewFeed } from './runtime.types.js';

/**
 * The runtime of one UI. It subscribes to `feed` at once and folds what it delivers (the
 * protocol's `applyViewEntry`, a snapshot at a time), so a UI draws `runtime.views(surface)` and
 * listens per view. `capabilities` is what the UI draws (`capabilitiesOf(catalogue)`): the
 * surfaces it lacks have their views placed on one it has. `widthClass` is the class of the place
 * it draws in, `medium` when not said. `sources` is the port the live data of bound views comes
 * through (`runtime.live()`); without it every bound source is `unavailable`. `actions` is the port the
 * actions of its views are sent through (`runtime.actions()`); without it every dispatch is refused
 * as `no_port`. `timers` is the monotonic clock and the timeout the input of media components is
 * batched with (the system's when absent; a test drives its own). Call `close()` to stop listening.
 */
export function createUiRuntime(params: {
  feed: ViewFeed;
  capabilities: UiCapabilities;
  widthClass?: WidthClass;
  sources?: SourcePort;
  actions?: ActionPort;
  timers?: MediaTimers;
}): UiRuntime {
  const { feed, capabilities, widthClass = DEFAULT_WIDTH_CLASS, sources, actions, timers } = params;

  return new UiRuntimeService({
    feed,
    capabilities,
    widthClass,
    ...(sources && { sources }),
    ...(actions && { actions }),
    ...(timers && { timers }),
  });
}
