import type { z } from 'zod';
import type { VIEW_REFUSAL_CODES, VIEW_REMOVAL_REASONS } from './views.constants.js';
import type { ViewIssue } from '../view/view.types.js';
import type {
  viewPatchEntrySchema,
  viewPutEntrySchema,
  viewRecordSchema,
  viewRemovedEntrySchema,
  viewsChannelEntrySchema,
  viewsSnapshotSchema,
} from './views-channel.validator.js';
import type { viewOwnerSchema, viewPatchOpSchema } from './views.validator.js';

/** Who may change a view: an extension by its name, or the harness. */
export type ViewOwner = z.infer<typeof viewOwnerSchema>;
/** Why a view left the channel. */
export type ViewRemovalReason = (typeof VIEW_REMOVAL_REASONS)[number];
/** One change to a view, addressed by a component id. */
export type ViewPatchOp = z.infer<typeof viewPatchOpSchema>;
/** A view as it now is, whole. */
export type ViewPutEntry = z.infer<typeof viewPutEntrySchema>;
/** A change to a view, by component id. */
export type ViewPatchEntry = z.infer<typeof viewPatchEntrySchema>;
/** A view left the channel. */
export type ViewRemovedEntry = z.infer<typeof viewRemovedEntrySchema>;
/** One entry of the views channel. */
export type ViewsChannelEntry = z.infer<typeof viewsChannelEntrySchema>;
/** One live view: its header, its current revision and content, and where it was first placed. */
export type ViewRecord = z.infer<typeof viewRecordSchema>;
/** The views as they stand, with the cursor to follow the views channel from. */
export type ViewsSnapshot = z.infer<typeof viewsSnapshotSchema>;
/** What a view is, apart from its content and revision: who owns it, which one it is, where it goes. */
export type ViewHeader = Omit<ViewRecord, 'rev' | 'root' | 'placedAt'>;
/** The views a client holds: the snapshot's, kept by `applyViewEntry`, in the order they were first placed. */
export type ViewsState = { views: ViewRecord[] };

/** Why the fold refused an entry. */
export type ViewRefusalCode = (typeof VIEW_REFUSAL_CODES)[number];

/**
 * What the fold says of an entry it will not apply, and the state is unchanged. `path` says where
 * (`rev`, `ops.2`, a view's own issues' paths), `resync` that the holder must ask again from the
 * snapshot, `issues` which bound a result broke. It never holds a value of the entry.
 */
export type ViewRefusal = {
  code: ViewRefusalCode;
  path: string;
  resync: boolean;
  issues?: ViewIssue[];
};

/**
 * What applying a patch's operations gives: the changed tree (not yet checked against the view
 * bounds), or why not.
 */
export type PatchApplied =
  { ok: true; root: unknown } | { ok: false; refusal: Omit<ViewRefusal, 'issues'> };

/** The result of folding an entry: the new state, or the refusal with the state left as it was. */
export type ViewFold = { ok: true; views: ViewsState } | { ok: false; refusal: ViewRefusal };
