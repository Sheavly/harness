import { z } from 'zod';
import { viewsClosedSchema, viewsOpenedSchema } from '../channel/channel.validator.js';
import { orderSchema, sequenceCursorSchema } from '../channel/cursor.validator.js';
import { VIEWS_CHANNEL_NAME } from '../node/node.constants.js';
import { timestampSchema } from '../time/time.validator.js';
import { viewKeySchema } from '../view/view.validator.js';
import {
  ENTRY_FITS_ISSUE,
  HEADER_RULES_ISSUE,
  MAX_PATCH_OPS,
  MAX_VIEWS_PER_CONVERSATION,
  PATCH_FITS_ISSUE,
  VIEW_REMOVAL_REASONS,
} from './views.constants.js';
import { sameView } from './views.utils.js';
import {
  fitsChannelEntry,
  holdsHeaderRules,
  viewHeaderShape,
  viewOwnerSchema,
  viewPatchOpSchema,
  viewRootSchema,
} from './views.validator.js';

/** What every entry of the views channel has: it is numbered and says when it was written. */
const viewsEntryShape = {
  channel: z.literal(VIEWS_CHANNEL_NAME),
  cursor: sequenceCursorSchema,
  at: timestampSchema,
};

/**
 * A view as it now is, whole: written when it first appears and whenever a change is too large to
 * patch. `rev` is the view's revision, which rises with each entry written for it; a holder
 * accepts a put of any higher one. `order` is required, since the position of the view's first put
 * in the conversation's write order is where it stays (`placedAt`).
 */
export const viewPutEntrySchema = z
  .strictObject({
    ...viewsEntryShape,
    order: orderSchema,
    type: z.literal('view_put'),
    ...viewHeaderShape,
    rev: z.int().positive(),
    root: viewRootSchema,
  })
  .refine(holdsHeaderRules, HEADER_RULES_ISSUE)
  .refine(fitsChannelEntry, ENTRY_FITS_ISSUE);

/**
 * A change to a view, by component id. A holder applies it only to the revision before it
 * (`rev` is held + 1); any other revision means it has missed or already has something, and it
 * asks again from the snapshot.
 */
export const viewPatchEntrySchema = z
  .strictObject({
    ...viewsEntryShape,
    order: orderSchema.exactOptional(),
    type: z.literal('view_patch'),
    owner: viewOwnerSchema,
    key: viewKeySchema,
    rev: z.int().positive(),
    ops: z.array(viewPatchOpSchema).min(1).max(MAX_PATCH_OPS),
  })
  .refine(fitsChannelEntry, PATCH_FITS_ISSUE);

/** A view left the channel, and why. */
export const viewRemovedEntrySchema = z.strictObject({
  ...viewsEntryShape,
  order: orderSchema.exactOptional(),
  type: z.literal('view_removed'),
  owner: viewOwnerSchema,
  key: viewKeySchema,
  reason: z.enum(VIEW_REMOVAL_REASONS),
});

/**
 * One entry of a conversation's views channel: the conversation opening and closing it, and each
 * view put, patched or removed. A UI that draws views reads only this channel.
 */
export const viewsChannelEntrySchema = z.discriminatedUnion('type', [
  viewsOpenedSchema,
  viewsClosedSchema,
  viewPutEntrySchema,
  viewPatchEntrySchema,
  viewRemovedEntrySchema,
]);

/** One live view in a snapshot: its header, its current revision and content, and where it was first placed. */
export const viewRecordSchema = z
  .strictObject({
    ...viewHeaderShape,
    rev: z.int().positive(),
    root: viewRootSchema,
    /** The `order` of the view's first put: its place in the transcript, for good. */
    placedAt: orderSchema,
  })
  .refine(holdsHeaderRules, HEADER_RULES_ISSUE);

/**
 * The views as they stand, sent first when a client asks for them: every live view, in the order
 * they were first placed. `cursor` is the entry of the views channel it covers up to, so the
 * client continues after it. It is a view and is not kept in the channel's log. Each view (owner
 * and key) is in it once.
 */
export const viewsSnapshotSchema = z
  .strictObject({
    channel: z.literal(VIEWS_CHANNEL_NAME),
    cursor: sequenceCursorSchema,
    at: timestampSchema,
    type: z.literal('snapshot'),
    views: z.array(viewRecordSchema).max(MAX_VIEWS_PER_CONVERSATION),
  })
  .refine(
    ({ views }) => views.every((view, index) => !views.slice(0, index).some(sameView(view))),
    { error: 'a snapshot has each view once', path: ['views'] },
  );
