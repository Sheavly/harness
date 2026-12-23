import type { SourcePort } from '../live/live.types.js';
import { createUiRuntime } from '../runtime/runtime.helper.js';
import type { UiRuntime } from '../runtime/runtime.types.js';
import { fakeViewFeed } from './view-feed.fake.js';

/** A runtime with no views that reads its live data through `sources` (none when not given). */
export function runtimeWith(sources?: SourcePort): UiRuntime {
  return createUiRuntime({
    feed: fakeViewFeed().feed,
    capabilities: { components: [], surfaces: [] },
    ...(sources && { sources }),
  });
}
