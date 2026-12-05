import { MAX_CHANNEL_ENTRY_CHARS } from '../channel/channel.constants.js';
import { jsonBytes } from '../extension/extension.utils.js';
import { VIEWS_CHANNEL_NAME } from '../node/node.constants.js';
import type { ViewComponent } from '../view/view.types.js';
import { validateView } from '../view/view-validate.utils.js';
import {
  MAX_VIEW_DATA_BYTES,
  MAX_VIEW_DATA_DEPTH,
  MAX_VIEWS_PER_CONVERSATION,
  RESYNC_REFUSAL_CODES,
  VIEW_PUT_MARGIN_CHARS,
  WORST_CASE_ENTRY_STAMP,
} from './views.constants.js';
import type {
  ViewFold,
  ViewHeader,
  ViewOwner,
  ViewPatchEntry,
  ViewPutEntry,
  ViewRecord,
  ViewRefusal,
  ViewRefusalCode,
  ViewRemovedEntry,
  ViewsChannelEntry,
  ViewsSnapshot,
  ViewsState,
} from './views.types.js';
import { applyPatchOps } from './views-ops.utils.js';

/**
 * Whether a view's `data` is within its bounds: at most `MAX_VIEW_DATA_BYTES` serialized (checked
 * first, a cyclic or unserializable value has no size), then at most `MAX_VIEW_DATA_DEPTH` deep,
 * found by a walk without recursion, so a hostile value never reaches a recursive parse.
 */
export function isDataWithinBounds(data: unknown): boolean {
  if (jsonBytes(data) > MAX_VIEW_DATA_BYTES) return false;

  const pending = [{ value: data, depth: 1 }];

  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    if (next.depth > MAX_VIEW_DATA_DEPTH) return false;

    if (typeof next.value === 'object' && next.value !== null) {
      for (const child of Object.values(next.value)) {
        pending.push({ value: child, depth: next.depth + 1 });
      }
    }
  }

  return true;
}

/**
 * The characters of the `view_put` entry a view would be written as, with the widest place, time,
 * order and revision an entry can have. Expects a header and root already checked against the
 * bounds of a view, which is what keeps the stringify from recursing deeply.
 */
export function viewPutEntryChars(params: { header: ViewHeader; root: unknown }): number {
  const { header, root } = params;
  const entry = {
    ...WORST_CASE_ENTRY_STAMP,
    channel: VIEWS_CHANNEL_NAME,
    type: 'view_put',
    ...headerOf(header),
    root,
  };

  return JSON.stringify(entry).length;
}

/**
 * Whether a view can always be written whole: the put of it, at its widest stamp, is at most an
 * entry's cap less `VIEW_PUT_MARGIN_CHARS`. A change is admitted only when the view it makes
 * does, since a patch merged into a put, or any later put, must then fit.
 */
export function fitsViewPutAdmission(params: { header: ViewHeader; root: unknown }): boolean {
  return viewPutEntryChars(params) <= MAX_CHANNEL_ENTRY_CHARS - VIEW_PUT_MARGIN_CHARS;
}

/** The views of a conversation that has put none. */
export function emptyViews(): ViewsState {
  return { views: [] };
}

/** What tells whether an owner is `target`: the harness, or the same extension. */
export function sameOwner(target: ViewOwner): (candidate: ViewOwner) => boolean {
  return (candidate) => {
    if (target.by === 'extension' && candidate.by === 'extension') {
      return target.extension === candidate.extension;
    }

    return target.by === candidate.by;
  };
}

/** What tells whether a view is the one `target` names: the same key under the same owner. */
export function sameView(target: {
  owner: ViewOwner;
  key: string;
}): (candidate: { owner: ViewOwner; key: string }) => boolean {
  const ownedAs = sameOwner(target.owner);

  return (candidate) => candidate.key === target.key && ownedAs(candidate.owner);
}

function refused(params: {
  code: ViewRefusalCode;
  path: string;
  issues?: ViewRefusal['issues'];
}): ViewFold {
  const { code, path, issues } = params;
  const resync = (RESYNC_REFUSAL_CODES as readonly string[]).includes(code);

  return { ok: false, refusal: { code, path, resync, ...(issues && { issues }) } };
}

/** Whether `candidate` is a catalogue component within every bound of a view (`validateView`). */
function isValidView(candidate: unknown): candidate is ViewComponent {
  return validateView(candidate).length === 0;
}

/**
 * What a put or a held view says it is, apart from its content and revision: a header with only
 * the fields it has, so nothing else the carrier holds comes along.
 */
export function headerOf(source: ViewHeader): ViewHeader {
  const { owner, key, kind, surface, anchor, title, ttl, data } = source;

  return {
    owner,
    key,
    surface,
    ...(kind !== undefined && { kind }),
    ...(anchor !== undefined && { anchor }),
    ...(title !== undefined && { title }),
    ...(ttl !== undefined && { ttl }),
    ...(data !== undefined && { data }),
  };
}

function replaceView(params: { views: ViewsState; record: ViewRecord }): ViewFold {
  const { views, record } = params;
  const isRecord = sameView(record);

  return {
    ok: true,
    views: {
      views: views.views.some(isRecord)
        ? views.views.map((view) => (isRecord(view) ? record : view))
        : [...views.views, record],
    },
  };
}

function foldPut(params: { views: ViewsState; entry: ViewPutEntry }): ViewFold {
  const { views, entry } = params;
  const held = views.views.find(sameView(entry));

  if (held && entry.rev <= held.rev) return refused({ code: 'stale', path: 'rev' });

  if (!held && views.views.length >= MAX_VIEWS_PER_CONVERSATION) {
    return refused({ code: 'too_many_views', path: 'key' });
  }

  if (!isValidView(entry.root)) {
    return refused({ code: 'invalid_view', path: 'root', issues: validateView(entry.root) });
  }

  const record = {
    ...headerOf(entry),
    rev: entry.rev,
    root: entry.root,
    placedAt: held?.placedAt ?? entry.order,
  };

  return replaceView({ views, record });
}

function foldPatch(params: { views: ViewsState; entry: ViewPatchEntry }): ViewFold {
  const { views, entry } = params;
  const held = views.views.find(sameView(entry));

  if (!held) return refused({ code: 'unknown_view', path: 'key' });

  if (entry.rev <= held.rev) return refused({ code: 'stale', path: 'rev' });

  if (entry.rev !== held.rev + 1) return refused({ code: 'out_of_order', path: 'rev' });

  const applied = applyPatchOps({ root: held.root, ops: entry.ops });

  if (!applied.ok) return refused(applied.refusal);

  // The whole result is checked, so an operation that breaks a bound or reuses an id is refused here.
  if (!isValidView(applied.root)) {
    return refused({ code: 'invalid_view', path: 'ops', issues: validateView(applied.root) });
  }

  return replaceView({ views, record: { ...held, rev: entry.rev, root: applied.root } });
}

function foldRemoved(params: { views: ViewsState; entry: ViewRemovedEntry }): ViewFold {
  const { views, entry } = params;
  const isRemoved = sameView(entry);

  if (!views.views.some(isRemoved)) return refused({ code: 'unknown_view', path: 'key' });

  return { ok: true, views: { views: views.views.filter((view) => !isRemoved(view)) } };
}

/**
 * Folds one entry of the views channel into `views`, the one rule from entries to views that the
 * runtime, a client, a replay and the tests all use. It is pure, reads no clock and says what it
 * refuses instead of throwing; a refused entry leaves the caller's `views` as it was.
 *
 * A put replaces a view of a higher revision (and keeps the `placedAt` the view first had), a
 * patch applies only on the revision after the one held, and a removal drops the view. The
 * RESULT of a put or a patch is checked against the catalogue's bounds (size, depth, count,
 * unique ids), so what the writer refused before writing no reader accepts after. An `opened`
 * entry starts the channel from nothing and a `closed` one ends it, leaving no views.
 * A refusal with `resync` says the holder's state and the writer's have parted, and it asks again
 * from the snapshot.
 */
export function applyViewEntry(params: { views: ViewsState; entry: ViewsChannelEntry }): ViewFold {
  const { views, entry } = params;

  switch (entry.type) {
    case 'opened':
    case 'closed':
      return { ok: true, views: emptyViews() };
    case 'view_put':
      return foldPut({ views, entry });
    case 'view_patch':
      return foldPatch({ views, entry });
    case 'view_removed':
      return foldRemoved({ views, entry });
  }
}

/** The snapshot of `views` as they stand after the entry at `cursor`, written at `at`. */
export function viewsSnapshotOf(params: {
  views: ViewsState;
  cursor: string;
  at: number;
}): ViewsSnapshot {
  const { views, cursor, at } = params;

  return { channel: VIEWS_CHANNEL_NAME, cursor, at, type: 'snapshot', views: views.views };
}
