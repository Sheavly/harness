import { MAX_VIEW_COMPONENTS } from '@sheavly/protocol/view/component.constants';
import type { MediaComponent } from '@sheavly/protocol/view/media.types';
import type { ComponentId } from '@sheavly/protocol/view/view.types';
import { isRecord } from '@sheavly/protocol/view/view-bounds.utils';
import { mediaSchema } from '@sheavly/protocol/view/view-media.validator';

function listOf(value: unknown): unknown[] {
  return Array.isArray(value) ? (value as unknown[]) : [];
}

/** The components a node holds that can themselves hold a media component, as the wire writes them. */
function heldBy(node: Record<string, unknown>): unknown[] {
  switch (node.type) {
    case 'stack':
    case 'section':
      return listOf(node.children);
    case 'list':
      return listOf(node.items);
    default:
      return [];
  }
}

/**
 * The media component `id` of a held view's root as the wire holds it (the unresolved tree: the
 * resolved one has degraded every media component), parsed against its schema, or `undefined`
 * when the view holds none by that id or it is not valid. A media component can only be the root
 * or in the children of a stack or a section or the items of a list, so those are the only places
 * looked in; the walk is iterative, so a deep tree cannot overflow the stack, and it stops at the
 * most components a view may hold.
 */
export function mediaOf(params: { root: unknown; id: ComponentId }): MediaComponent | undefined {
  const pending: unknown[] = [params.root];
  let visited = 0;

  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    visited += 1;

    if (visited > MAX_VIEW_COMPONENTS) return undefined;

    if (!isRecord(next)) continue;

    if (next.type === 'media' && next.id === params.id) {
      const parsed = mediaSchema.safeParse(next);

      return parsed.success ? parsed.data : undefined;
    }

    pending.push(...heldBy(next).toReversed());
  }

  return undefined;
}
