import type { ViewComponent } from '@sheavly/protocol/view/view.types';
import type { ViewOwner } from '@sheavly/protocol/views/views.types';
import type { OptionalSurface, ViewSurface } from '../catalogue/catalogue.types.js';
import type { ResolvedView, ViewRef } from './runtime.types.js';

/** A string that names a view: its owner and key (neither holds a `/`). */
export function viewId(ref: ViewRef): string {
  return `${ownerId(ref.owner)}/${ref.key}`;
}

function ownerId(owner: ViewOwner): string {
  return owner.by === 'harness' ? 'harness' : `extension:${owner.extension}`;
}

/** Whether a resolved root can be drawn on a one-line status: text and progress, or a stack of them. */
function fitsStatusLine(root: ViewComponent): boolean {
  switch (root.type) {
    case 'text':
    case 'progress':
      return true;
    case 'stack':
      return root.children.every(fitsStatusLine);
    default:
      return false;
  }
}

/**
 * Where a UI places a view declared for `declared` (spec §8.1: a surface is a hint plus
 * constraints, never a command). `transcript` is every UI's. A UI without `status` shows a status
 * view in the transcript, and so does one whose root is more than a status line can hold; a UI
 * without `panel` shows it in the transcript; a notification goes to the status line when the UI
 * has one and the root fits it, else to the transcript. The expiry of a notification is the
 * host's (`view_removed`), never a timer here.
 */
export function placeOn(params: {
  declared: ViewSurface;
  root: ViewComponent;
  surfaces: readonly OptionalSurface[];
}): ViewSurface {
  const { declared, root, surfaces } = params;
  const statusFits = surfaces.includes('status') && fitsStatusLine(root);

  switch (declared) {
    case 'transcript':
      return 'transcript';
    case 'status':
      return statusFits ? 'status' : 'transcript';
    case 'panel':
      return surfaces.includes('panel') ? 'panel' : 'transcript';
    case 'notification':
      if (surfaces.includes('notification')) return 'notification';

      return statusFits ? 'status' : 'transcript';
  }
}

/** Order by where the view was first placed in the conversation, then by owner and key, so it is total. */
export function byPlacement(params: { a: ResolvedView; b: ResolvedView }): number {
  const { a, b } = params;

  if (a.placedAt !== b.placedAt) return a.placedAt - b.placedAt;

  const left = viewId(a);
  const right = viewId(b);

  if (left === right) return 0;

  return left < right ? -1 : 1;
}
