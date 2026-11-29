import type { ChannelEvent } from '@sheavly/runtime/nodes/nodes.types';
import { MAX_EARLY_BYTES, MAX_QUEUED_FRAMES } from './subscriptions.constants.js';
import type { ChannelState } from './subscriptions.types.js';

/** What a stored event holds in memory while the history is read: the JSON of its entry. */
const bytesOfEvent = (event: ChannelEvent): number =>
  event.type === 'stored' ? JSON.stringify(event.entry).length : 0;

/**
 * Keeps in `early` what a writer told of a channel while its history is read, up to what a
 * subscription holds: `MAX_QUEUED_FRAMES` events and `MAX_EARLY_BYTES` of their JSON. Past either
 * the channel is marked `overflowed` and keeps no more, and it is cut off when it is joined. A live
 * event is dropped, not kept: the snapshot of the open items taken at the join covers everything
 * told until then.
 */
export function keepEarlyEvent(params: {
  state: ChannelState;
  early: ChannelEvent[];
  event: ChannelEvent;
}): void {
  const { state, early, event } = params;

  if (event.type === 'live') return;

  const bytes = bytesOfEvent(event);

  if (early.length >= MAX_QUEUED_FRAMES || state.earlyBytes + bytes > MAX_EARLY_BYTES) {
    state.overflowed = true;

    return;
  }

  early.push(event);
  state.earlyBytes += bytes;
}
