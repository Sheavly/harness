import type { ChannelEntry } from '@sheavly/core/store/store.types';
import { closedAt } from './output-chunks.utils.js';
import type { ChannelState } from './subscriptions.types.js';

/**
 * The entry a channel's writer told, for a channel with output: a `closed` entry comes after all
 * of the output (what waits to be batched is sent first), and stands where the output ended. The
 * capture closes before the node ends, so every chunk was told before this entry.
 */
export function entryAfterOutput(params: {
  state: ChannelState;
  entry: ChannelEntry;
}): ChannelEntry {
  const { state, entry } = params;

  if (!state.tail || entry.type !== 'closed') return entry;

  state.tail.flush();

  return closedAt({ entry, end: state.tail.taken });
}
