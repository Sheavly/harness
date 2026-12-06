import type { UiCapabilities, WidthClass } from '../catalogue/catalogue.types.js';
import { DEFAULT_WIDTH_CLASS } from './runtime.constants.js';
import { UiRuntimeService } from './runtime.service.js';
import type { UiRuntime, ViewFeed } from './runtime.types.js';

/**
 * The runtime of one UI. It subscribes to `feed` at once and folds what it delivers (the
 * protocol's `applyViewEntry`, a snapshot at a time), so a UI draws `runtime.views(surface)` and
 * listens per view. `capabilities` is what the UI draws (`capabilitiesOf(catalogue)`): the
 * surfaces it lacks have their views placed on one it has. `widthClass` is the class of the place
 * it draws in, `medium` when not said. Call `close()` to stop listening.
 */
export function createUiRuntime(params: {
  feed: ViewFeed;
  capabilities: UiCapabilities;
  widthClass?: WidthClass;
}): UiRuntime {
  const { feed, capabilities, widthClass = DEFAULT_WIDTH_CLASS } = params;

  return new UiRuntimeService({ feed, capabilities, widthClass });
}
