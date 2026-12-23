import type { ViewFeedEvent, ViewRef } from '../runtime/runtime.types.js';

/** Who a test view belongs to: an extension by its name, or the harness. */
type Owner = { by: 'extension'; extension: string } | { by: 'harness' };

/** An owner as a test names it: `'harness'`, or an extension's name. */
function ownerOf(name: string): Owner {
  return name === 'harness' ? { by: 'harness' } : { by: 'extension', extension: name };
}

/** The reference to a test view: `main` of the extension `owner`, or of the harness. */
export function viewRefOf(owner: string): ViewRef {
  return { owner: ownerOf(owner), key: 'main' };
}

/** The fields every entry of the views channel has, for the cursor at `position`. */
function stamp(position: number) {
  return { channel: 'views', cursor: `s${String(position)}`, at: 1_000 + position };
}

type ViewParams = { owner?: string; key?: string };

/**
 * A `view_put` entry as plain JSON, the owner `build` and the key `main` unless said. `order` is
 * where the view is first placed. `extra` adds or overrides any field (a title, a ttl, a hostile one).
 */
export function putEntry(
  params: {
    root: unknown;
    rev?: number;
    order?: number;
    surface?: string;
    position?: number;
    extra?: Record<string, unknown>;
  } & ViewParams,
): Record<string, unknown> {
  const {
    root,
    rev = 1,
    order = 10,
    surface = 'transcript',
    owner = 'build',
    key = 'main',
  } = params;

  return {
    ...stamp(params.position ?? rev),
    order,
    type: 'view_put',
    owner: ownerOf(owner),
    key,
    surface,
    rev,
    root,
    ...params.extra,
  };
}

/** A `view_patch` entry as plain JSON. */
export function patchEntry(
  params: {
    ops: unknown[];
    rev: number;
    position?: number;
  } & ViewParams,
): Record<string, unknown> {
  const { ops, rev, owner = 'build', key = 'main' } = params;

  return {
    ...stamp(params.position ?? rev),
    type: 'view_patch',
    owner: ownerOf(owner),
    key,
    rev,
    ops,
  };
}

/** A `view_removed` entry as plain JSON. */
export function removedEntry(params: { position?: number; reason?: string } & ViewParams) {
  const { owner = 'build', key = 'main', position = 9, reason = 'removed' } = params;

  return { ...stamp(position), type: 'view_removed', owner: ownerOf(owner), key, reason };
}

/** The `opened` entry that starts the views channel: from nothing, written with catalogue 1.0. */
export function openedEntry(): Record<string, unknown> {
  return { ...stamp(0), type: 'opened', catalogue: { major: 1, minor: 0 } };
}

/** The `closed` entry that ends the views channel. */
export function closedEntry(position = 99): Record<string, unknown> {
  return { ...stamp(position), type: 'closed' };
}

/** A view of a snapshot as plain JSON: its header, revision, content and where it was first placed. */
export function snapshotView(
  params: {
    root: unknown;
    rev?: number;
    placedAt?: number;
    surface?: string;
    extra?: Record<string, unknown>;
  } & ViewParams,
): Record<string, unknown> {
  const {
    root,
    rev = 1,
    placedAt = 10,
    surface = 'transcript',
    owner = 'build',
    key = 'main',
  } = params;

  return { owner: ownerOf(owner), key, surface, rev, root, placedAt, ...params.extra };
}

/** The event of a feed that delivers `entry`. */
export function entryEvent(entry: unknown): ViewFeedEvent {
  return { type: 'entry', entry };
}

/** The event of a feed that delivers a snapshot of `views`, the entry at `position` being the last it covers. */
export function snapshotEvent(params: { views: unknown[]; position?: number }): ViewFeedEvent {
  return {
    type: 'snapshot',
    snapshot: { ...stamp(params.position ?? 1), type: 'snapshot', views: params.views },
  };
}
