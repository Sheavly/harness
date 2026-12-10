import type { ChannelEntry } from '@sheavly/core/store/store.types';
import type { ChannelWrites } from './channel-writes.service.js';
import { sequenceCursor } from './node-channel-entries.utils.js';
import type { Begun } from './nodes.types.js';

/**
 * Queues the entry `build` makes for the next place of a numbered channel. A `build` that throws
 * (an event JSON cannot carry, a BigInt in a tool's artifact; an item that cannot be stored) means
 * the channel cannot hold the run whole, so it takes no more entries, as after a write that failed.
 * Queued with the writes, so what was told before it is stored first, and this listener never
 * throws into the run.
 */
export function queueNextEntry(params: {
  writes: ChannelWrites;
  channel: string;
  state: Begun & { kind: 'sequence' };
  build: (cursor: string) => ChannelEntry;
}): void {
  const { writes, channel, state, build } = params;
  let built: ChannelEntry;

  try {
    built = build(sequenceCursor(state.next));
  } catch (caughtError) {
    writes.breakAfterQueued({ channel, state, error: caughtError });

    return;
  }

  writes.write({ state, entry: built });
  state.next += 1;
}
