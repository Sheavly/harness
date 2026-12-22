import { z } from 'zod';
import { channelEntrySchema, channelNameSchema } from '../channel/channel.validator.js';
import { cursorSchema } from '../channel/cursor.validator.js';
import { cursorKind, isConversationChannel } from '../channel/channel.utils.js';
import { extensionQualifiedNameSchema } from '../extension/extension.validator.js';
import { itemDeltaEventSchema, itemStartedEventSchema } from '../item/item.validator.js';
import { TREE_CHANNEL_NAME, VIEWS_CHANNEL_NAME } from '../node/node.constants.js';
import { treeChannelEntrySchema, treeSnapshotSchema } from '../tree/tree.validator.js';
import { usageChannelEntrySchema, usageSnapshotSchema } from '../usage/usage-channel.validator.js';
import { viewsChannelEntrySchema, viewsSnapshotSchema } from '../views/views-channel.validator.js';
import {
  CHANNEL_END_REASONS,
  END_EVENT,
  HEAD_EVENT,
  LIVE_EVENT,
  MAX_SUBSCRIPTIONS,
  MAX_TAIL_BYTES,
  REPLAYED_EVENT,
  TAIL_PATTERN,
} from './subscription.constants.js';
import { literalTypesOf, tailCount, tailLimit } from './subscription.utils.js';
import { attachedUiCapabilitiesSchema } from './ui-capabilities.validator.js';

/**
 * Where in a channel to start. `start`: the first entry. `now`: nothing that is already there,
 * only what comes. `tail:<n>`: the last `n` entries of a channel that numbers its entries, the
 * last `n` bytes of the output of a command or a service. `snapshot`, for a channel of the
 * conversation itself (the tree, usage): its view as it stands, then what follows. Or a cursor the client
 * was given: what follows it. The schema cannot see which kind a node's channel is, so it bounds
 * `n` by `MAX_TAIL_BYTES` for any channel and by `MAX_TAIL` on a channel of the conversation itself
 * only. The server must apply `tailLimit` of the
 * kind it resolves each channel to (`MAX_TAIL` for an agent's), and refuse a `tail` or cursor of
 * the wrong kind for its channel, before it reads anything. A position is refused, never clamped.
 */
export const subscribeFromSchema = z.union([
  z.literal('start'),
  z.literal('now'),
  z.literal('snapshot'),
  z
    .string()
    .regex(TAIL_PATTERN, 'must be tail: and a whole number of at least 1')
    .refine((from) => (tailCount(from) ?? 0) <= MAX_TAIL_BYTES, {
      error: `tail may ask for at most ${String(MAX_TAIL_BYTES)}`,
    }),
  cursorSchema,
]);

/** One channel to follow and where to start in it. */
const subscriptionSchema = z.object({ channel: channelNameSchema, from: subscribeFromSchema });

/** Whether the request follows the tree channel. */
const followsTree = (subscriptions: readonly { channel: string }[]) =>
  subscriptions.some(({ channel }) => channel === TREE_CHANNEL_NAME);

/** Whether the request follows the views channel. */
const followsViews = (subscriptions: readonly { channel: string }[]) =>
  subscriptions.some(({ channel }) => channel === VIEWS_CHANNEL_NAME);

/**
 * `QUERY /conversations/:id/subscribe`: the channels to follow and where to start in each. The
 * server keeps no connection state, so on a reconnect a client sends its last cursor for each
 * channel again. `approvals`: this client answers approvals, so while it is connected one waits for
 * an answer; with none connected an approval is refused at once. It is a claim, not a check.
 * `ui`: what the UI that follows the views channel can draw and take; the host keeps it while the
 * subscription is open, so an extension learns which surfaces and components are attached. A
 * subscription that follows the views channel without `ui` is a UI that draws the transcript only.
 *
 * The request holds together: at least one channel and at most `MAX_SUBSCRIPTIONS`, none twice,
 * `snapshot` only on a channel of the conversation itself, those channels numbered (a byte offset
 * or a tail over `MAX_TAIL` on one is refused), `approvals` only with the tree channel, where
 * an approval can be seen, and `ui` only with the views channel. Whether a channel is the conversation's, and whether a cursor is past the end or before
 * what the log still holds (`cursor_out_of_range`), only the server can tell.
 */
export const subscribeRequestSchema = z
  .object({
    subscriptions: z.array(subscriptionSchema).min(1).max(MAX_SUBSCRIPTIONS),
    approvals: z.boolean().exactOptional(),
    ui: attachedUiCapabilitiesSchema.exactOptional(),
  })
  .refine(
    ({ subscriptions }) =>
      new Set(subscriptions.map(({ channel }) => channel)).size === subscriptions.length,
    {
      error: 'a channel is followed once',
      path: ['subscriptions'],
    },
  )
  .refine(
    ({ subscriptions }) =>
      subscriptions.every(
        ({ channel, from }) => from !== 'snapshot' || isConversationChannel(channel),
      ),
    { error: 'only a channel of the conversation itself has a snapshot', path: ['subscriptions'] },
  )
  .refine(
    ({ subscriptions }) =>
      subscriptions
        .filter(({ channel }) => isConversationChannel(channel))
        .every(({ from }) => {
          const tail = tailCount(from);

          if (tail !== undefined) return tail <= tailLimit('sequence');

          return !cursorSchema.safeParse(from).success || cursorKind(from) === 'sequence';
        }),
    {
      error:
        'a channel of the conversation itself is numbered: a sequence cursor, and a tail of at most MAX_TAIL',
      path: ['subscriptions'],
    },
  )
  .refine(({ subscriptions, approvals }) => approvals !== true || followsTree(subscriptions), {
    error: 'approvals needs the tree channel, where an approval is seen',
    path: ['approvals'],
  })
  .refine(({ subscriptions, ui }) => ui === undefined || followsViews(subscriptions), {
    error: 'ui needs the views channel, where the views it describes are drawn',
    path: ['ui'],
  });

/**
 * Where a channel stood when a subscription at `now` opened: the cursor of the newest entry it
 * held. Sent first, once per such channel, so a client that hears no entry before the connection
 * drops still has a cursor to resume after, and misses nothing written meanwhile. Not an entry:
 * it is not in the channel's log.
 */
export const channelHeadFrameSchema = z.object({
  type: z.literal(HEAD_EVENT),
  channel: channelNameSchema,
  cursor: cursorSchema,
});

/**
 * Where the replay of one channel ended: sent once, after the history a subscription from `start`,
 * a cursor or a tail sent for it and before anything the channel received after, so every frame
 * of the channel after it is live and none is missing or repeated across it. `cursor` is that of
 * the last entry replayed; absent when no entry was (a channel with no history, or nothing after
 * the cursor asked for). Not an entry: it is not in the channel's log. A reader that has the
 * `replayed` frame of every channel it follows holds each one's whole history.
 */
export const channelReplayedFrameSchema = z.object({
  type: z.literal(REPLAYED_EVENT),
  channel: channelNameSchema,
  cursor: cursorSchema.exactOptional(),
});

/**
 * One channel of a subscription ended (`CHANNEL_END_REASONS`), and no more frames of it follow;
 * the others go on, and the stream closes after the last. `cursor` is the cursor of the last frame
 * delivered for it, an entry's or the head's: a client that was cut off resumes after it. Absent
 * when nothing was delivered, and the client then asks again from the position it asked for.
 */
export const channelEndFrameSchema = z.object({
  type: z.literal(END_EVENT),
  channel: channelNameSchema,
  reason: z.enum(CHANNEL_END_REASONS),
  cursor: cursorSchema.exactOptional(),
});

/**
 * What an item says as it happens and the channel does not store: an item started, or a message's
 * text grew. It has no cursor and no `id`, so it is outside the cursor rules: a client's last
 * cursor for the channel is never one of its, and a resume by cursor never replays one. The object
 * is strict, so a cursor on it is refused, not dropped.
 */
export const liveFrameSchema = z.strictObject({
  type: z.literal(LIVE_EVENT),
  channel: channelNameSchema,
  event: z.union([itemStartedEventSchema, itemDeltaEventSchema]),
});

/**
 * What one frame of a subscribe stream holds, as JSON: an entry of a channel (event `entry`; its
 * envelope carries its own channel and cursor), where a channel stood (`head`), where the replay
 * of a channel ended (`replayed`), the end of a channel (`end`), a conversation channel's view as
 * it stands (`snapshot`: the tree's, usage's or views'), or what an item says as it happens (`live`, which
 * has no cursor). An entry is a node's channel's, or one of the conversation's own channels'. A
 * frame has no `id`: one id cannot carry several cursors, so a client keeps the last cursor of
 * each channel and sends them again on a reconnect.
 */
export const subscribeFrameSchema = z.union([
  channelEntrySchema,
  treeChannelEntrySchema,
  usageChannelEntrySchema,
  viewsChannelEntrySchema,
  channelHeadFrameSchema,
  channelReplayedFrameSchema,
  channelEndFrameSchema,
  liveFrameSchema,
  treeSnapshotSchema,
  usageSnapshotSchema,
  viewsSnapshotSchema,
]);

/** Every frame and entry type `subscribeFrameSchema` names as a literal, derived from it. */
export const KNOWN_FRAME_TYPES: ReadonlySet<string> = new Set(literalTypesOf(subscribeFrameSchema));

/**
 * Whether `json` is a frame of a type this release does not know: a JSON object whose `type` is a
 * string that is neither in `KNOWN_FRAME_TYPES` nor an extension's own entry type (`<extension>.<name>`,
 * which no built-in type has, and which `subscribeFrameSchema` still checks). A reader skips such a
 * frame so that a type added later does not stop it; a frame of a known type is parsed, and one that
 * does not parse is malformed, not unknown.
 */
export function isUnknownFrameType(json: unknown): boolean {
  if (typeof json !== 'object' || json === null || !('type' in json)) return false;

  const { type } = json;

  return (
    typeof type === 'string' &&
    !KNOWN_FRAME_TYPES.has(type) &&
    !extensionQualifiedNameSchema.safeParse(type).success
  );
}
