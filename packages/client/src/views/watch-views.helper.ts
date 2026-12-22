import { VIEWS_CHANNEL_NAME } from '@sheavly/protocol/node/node.constants';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { AttachedUiCapabilities } from '@sheavly/protocol/subscription/subscription.types';
import type { ViewsState } from '@sheavly/protocol/views/views.types';
import { emptyViews } from '@sheavly/protocol/views/views.utils';
import type { createClient } from '../client/client.helper.js';
import { followChannelView } from '../client/follow-view.helper.js';
import { AnswerError } from '../errors/client.errors.js';
import { ResyncRequestedError } from '../errors/resync-requested.errors.js';
import { foldViewsEvent, viewsEventOf } from './views-fold.utils.js';
import { MAX_VIEWS_RESYNCS, VIEWS_RESYNC_WINDOW_MS } from './views.constants.js';
import type { ViewsFrameEvent, WatchedViews } from './views.types.js';

/**
 * Notes a refusal at `at` in `refusals` (the times of those still in the window, oldest first) and
 * throws when there are more than `MAX_VIEWS_RESYNCS` of them within `VIEWS_RESYNC_WINDOW_MS`.
 */
function keepWithinBudget(params: { refusals: number[]; at: number }): void {
  const { refusals, at } = params;

  while (refusals[0] !== undefined && at - refusals[0] >= VIEWS_RESYNC_WINDOW_MS) refusals.shift();

  refusals.push(at);

  if (refusals.length > MAX_VIEWS_RESYNCS) {
    throw new AnswerError({
      route: 'streamChannels',
      cause: `the views and the channel parted ${String(refusals.length)} times within ${String(VIEWS_RESYNC_WINDOW_MS)} ms`,
    });
  }
}

/**
 * Follows conversation `id`'s views: the snapshot first, then the views channel's entries after it,
 * so `views()` is the registry as it stands (each view once, in the order they were first placed)
 * and `onChange` is told each time it changes. It follows as any conversation channel is followed
 * (`followChannelView`): a dropped connection resumes after the last entry, with nothing missed and
 * nothing repeated, and a position the server no longer holds (`cursor_out_of_range`) is asked for
 * again from `snapshot`, which replaces the views. An entry that does not fit the views
 * (`out_of_order`, `unknown_view`) does the same, as does `resync()`; an entry told again changes
 * nothing. A refused entry never changes `views()`. A snapshot always makes a new views object, so
 * `onChange` is told of one even when it equals the views held (after `resync()` on unchanged
 * views): unlike `followChannelView`'s other folds, it is not skipped.
 *
 * `onFrame` is told, in order and once, of each snapshot and entry the client took, schema-parsed
 * (the protocol's schemas accepted them, which is not to say their strings are safe to draw), for a
 * UI runtime that folds the views itself and asks for a snapshot (`resync()`) when its own fold
 * refuses an entry. An entry the fold throws on (`out_of_order`, `unknown_view`, the `invalid_`
 * ones) is not told; a stale one is, since it is folded without a change. It runs before the new views are assigned and before `onChange`, so `views()`
 * called inside it is still the previous state. If it throws, the views are not advanced and
 * `ended` rejects with the caller's error.
 *
 * `ended` rejects with `ChannelFailedError` when the channel ends `failed` (storing it failed, or
 * its conversation closed), with `AnswerError` for an entry no writer would have written and for
 * more than `MAX_VIEWS_RESYNCS` refusals of the fold that ask for a resync (`out_of_order`,
 * `unknown_view`) within `VIEWS_RESYNC_WINDOW_MS`, however the views change in between, with a
 * refusal, and with whatever `onChange` or `onFrame` throws; it resolves when the channel ends
 * `completed` and when `signal` aborts, which ends it quietly. A server that has no views channel
 * refuses the first connection, which is thrown at once. The count is per watch.
 *
 * Bounded: those fold refusals, at most `MAX_VIEWS_RESYNCS` per window. Not bounded: a server that
 * answers `cursor_out_of_range` to every resume (asked again from the snapshot at once, no backoff,
 * as `followChannelView` does), a caller that calls `resync()` in a loop (outside the budget), and
 * the length of a stream of entries. Each re-ask puts a full snapshot on the wire and parses it, up
 * to the protocol's bounds. Measured over real HTTP on a loaded machine, so read the figures as
 * orders of magnitude: about 11 to 12.6 MB for 255 to 256 views, roughly 200 ms of client CPU plus
 * 100 to 150 ms of server CPU, 200 to 300 ms of wall time, and a transient client heap rise of
 * 100 MB or more; ten in a row took about 3 s and moved about 110 MB. The budget therefore caps
 * what a hostile server can cost the client at about five snapshots (about 56 MB) per window, an
 * estimate extrapolated from these figures and not measured at full size.
 *
 * `capabilities` says what this UI can draw and take (`AttachedUiCapabilities`: a catalogue's
 * components and surfaces, and what the app adds); it is sent as `ui` on every connection, so the
 * conversation counts this watch as an attached UI for as long as it is open. Nothing is sent
 * without it, and then the watch counts as a UI that draws the transcript only. It is not
 * checked here: the server's schema refuses a value off the type.
 *
 * `onFrame` is handed the event frozen one level deep (the snapshot's `views` array is the watch's
 * own state): the payload is read-only, do not mutate it. `now` is the clock in ms
 * (`performance.now()` unless set), for a test that must not wait.
 */
export async function watchViews(params: {
  client: ReturnType<typeof createClient>;
  id: ConversationId;
  onChange: (views: ViewsState) => void;
  onFrame?: (event: ViewsFrameEvent) => void;
  capabilities?: AttachedUiCapabilities;
  signal: AbortSignal;
  now?: () => number;
}): Promise<WatchedViews> {
  const {
    client,
    id,
    onChange,
    onFrame,
    capabilities,
    signal,
    now = () => performance.now(),
  } = params;
  const refusals: number[] = [];
  const watch = await followChannelView({
    client,
    id,
    onChange,
    signal,
    channel: VIEWS_CHANNEL_NAME,
    empty: emptyViews(),
    ...(capabilities !== undefined && { capabilities }),
    fold: ({ view, frame }) => {
      const event = viewsEventOf(frame);

      if (!event) return view;

      try {
        const next = foldViewsEvent({ views: view, event });

        onFrame?.(event);

        return next;
      } catch (caughtError) {
        // No entry resets the budget: a hostile server could alternate a change with a refusal.
        if (caughtError instanceof ResyncRequestedError) keepWithinBudget({ refusals, at: now() });

        throw caughtError;
      }
    },
  });

  return { views: watch.view, ended: watch.ended, resync: watch.resync };
}
