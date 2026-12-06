import type { ViewOwner } from '@sheavly/protocol/views/views.types';
import type { CheckedPut, ViewPatchRequest } from '../views/views.types.js';

/**
 * Test-only: a held view that already holds a component of a type a newer writer made (an opaque
 * node, which only a protocol that keeps such a component can hold).
 */
export function heldViewWithOpaque(owner: ViewOwner): CheckedPut & { rev: number } {
  return {
    header: { owner, key: 'main', surface: 'transcript' },
    rev: 1,
    root: {
      type: 'stack',
      id: 'root',
      children: [
        { type: 'text', id: 'status', content: 'starting' },
        {
          type: 'future-chart',
          id: 'chart',
          alt: 'a chart',
          fallback: { type: 'text', content: 'c' },
        },
      ],
    } as unknown as CheckedPut['root'],
  };
}

/** Test-only: a patch of the view `main` of `owner` with `ops`. */
export function patchRequestOf(params: { ops: unknown[]; owner: ViewOwner }): ViewPatchRequest {
  return { owner: params.owner, key: 'main', ops: params.ops };
}
