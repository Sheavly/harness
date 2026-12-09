import type {
  ViewsChannelEntry,
  ViewsSnapshot,
  ViewsState,
} from '@sheavly/protocol/views/views.types';

/**
 * A conversation's views as they are followed: `views()` is the registry as it stands, `ended`
 * settles when the following does (the signal aborted, or the channel ended) or rejects with why it
 * could not go on, and `resync()` asks for the views afresh, from the snapshot, which replaces them.
 * Attach a handler to `ended`: a failure with none is an unhandled rejection.
 */
export type WatchedViews = {
  views: () => ViewsState;
  ended: Promise<void>;
  resync: () => void;
};

/**
 * A frame of the views channel as the client took it: the snapshot, which replaces the views, or an
 * entry of the channel, which is folded in. The shape a UI runtime's feed hands on (`snapshot` and
 * `entry` events): schema-parsed, which means the protocol's schemas accepted it, not that its
 * strings (alt text, text runs) are safe to draw. A UI draws the runtime's views, never this.
 */
export type ViewsFrameEvent =
  { type: 'snapshot'; snapshot: ViewsSnapshot } | { type: 'entry'; entry: ViewsChannelEntry };
