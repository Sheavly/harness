import { jsonBytes } from '@sheavly/protocol/extension/extension.utils';
import { MAX_VIEW_BYTES } from '@sheavly/protocol/view/component.constants';
import type { ViewComponent } from '@sheavly/protocol/view/view.types';
import { MAX_PATCH_OPS } from '@sheavly/protocol/views/views.constants';
import type { ViewPatchOp } from '@sheavly/protocol/views/views.types';
import type { PendingChange } from './views.types.js';

/**
 * What a view's not yet written changes come to once `change` joins them: a put is the whole
 * state, so it stands in for everything before it, and what follows a put changes the state the
 * put will write; patches merge by keeping their operations in order, which a reader applies as it
 * would the patches one by one.
 */
export function mergedChange(params: {
  pending: PendingChange | undefined;
  change: PendingChange;
}): PendingChange {
  const { pending, change } = params;

  if (!pending) return change;

  if (change.kind === 'put' || pending.kind === 'put') return { kind: 'put' };

  return { kind: 'patch', ops: [...pending.ops, ...change.ops] };
}

/**
 * Whether merged operations are better written as the view whole: more operations than a patch
 * holds, more bytes than a view may have (so the entry could not be stored), or no smaller than
 * the view they change.
 */
export function isBetterAsPut(params: {
  ops: readonly ViewPatchOp[];
  root: ViewComponent;
}): boolean {
  const { ops, root } = params;
  const bytes = jsonBytes(ops);

  return ops.length > MAX_PATCH_OPS || bytes > MAX_VIEW_BYTES || bytes >= jsonBytes(root);
}
