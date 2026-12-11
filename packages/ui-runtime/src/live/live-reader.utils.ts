import type { ViewOwner } from '@sheavly/protocol/views/views.types';
import type { LiveReader, LiveSources } from './live.types.js';

/** The reader for the views of one owner: the lines of a source as that owner's view sees them. */
export function liveReaderOf(params: { live: LiveSources; owner: ViewOwner }): LiveReader {
  const { live, owner } = params;

  return {
    snapshot: ({ source, tail }) => live.snapshot({ source, owner, ...(tail && { tail }) }),
  };
}
