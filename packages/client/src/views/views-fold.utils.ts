import { VIEWS_CHANNEL_NAME } from '@sheavly/protocol/node/node.constants';
import type { SubscribeFrame } from '@sheavly/protocol/subscription/subscription.types';
import type { ViewsState } from '@sheavly/protocol/views/views.types';
import {
  viewsChannelEntrySchema,
  viewsSnapshotSchema,
} from '@sheavly/protocol/views/views-channel.validator';
import { applyViewEntry } from '@sheavly/protocol/views/views.utils';
import { AnswerError } from '../errors/client.errors.js';
import { ResyncRequestedError } from '../errors/resync-requested.errors.js';
import type { ViewsFrameEvent } from './views.types.js';

/**
 * The views channel's snapshot or entry that `frame` is, and nothing for any other frame (a head, an
 * end, a node's entry, an entry of a type this version does not know). The event, the snapshot's
 * `views` array (which becomes the watch's own state) and the entry are frozen one level deep: a
 * caller cannot empty or reorder the watch's views through it. Nothing below that is frozen, since
 * a snapshot can be large and is not copied.
 */
export function viewsEventOf(frame: SubscribeFrame): ViewsFrameEvent | undefined {
  if (frame.channel !== VIEWS_CHANNEL_NAME) return undefined;

  if (frame.type === 'snapshot') {
    const snapshot = viewsSnapshotSchema.safeParse(frame);

    if (!snapshot.success) return undefined;

    Object.freeze(snapshot.data.views);

    return Object.freeze({ type: 'snapshot', snapshot: Object.freeze(snapshot.data) });
  }

  const entry = viewsChannelEntrySchema.safeParse(frame);

  return entry.success
    ? Object.freeze({ type: 'entry', entry: Object.freeze(entry.data) })
    : undefined;
}

/**
 * `views` after `event`: a snapshot is the views as they stand and replaces them, an entry is folded
 * in by the protocol's one rule (`applyViewEntry`). It returns the views it was given, the same
 * object, when nothing changed: the channel's opening on views that are none, and an entry told
 * again (`stale`). An entry the fold refuses never changes the views: when the views and the
 * channel have parted (`out_of_order`, `unknown_view`) it throws `ResyncRequestedError`, and for any
 * other refusal, which a writer would not have written, `AnswerError` (its code only: a refusal's
 * issues may quote a view).
 */
export function foldViewsEvent(params: { views: ViewsState; event: ViewsFrameEvent }): ViewsState {
  const { views, event } = params;

  if (event.type === 'snapshot') return { views: event.snapshot.views };

  const folded = applyViewEntry({ views, entry: event.entry });

  if (folded.ok) {
    const stillNone = folded.views.views.length === 0 && views.views.length === 0;

    return stillNone ? views : folded.views;
  }

  const { code, resync } = folded.refusal;

  if (code === 'stale') return views;

  if (resync) throw new ResyncRequestedError({ reason: code });

  throw new AnswerError({
    route: 'streamChannels',
    cause: `the views channel sent an entry no writer would have written (${code})`,
  });
}
