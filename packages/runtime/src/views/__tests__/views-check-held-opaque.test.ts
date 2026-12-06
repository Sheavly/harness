import { describe, expect, it } from 'vitest';
import { heldViewWithOpaque, patchRequestOf } from '../../testing/held-opaque.fake.js';
import { checkPatch } from '../views-check.helper.js';

const owners = [
  ['an extension', { by: 'extension', extension: 'build' }],
  ['the harness', { by: 'harness' }],
] as const;

describe.each(owners)('a patch by %s to a held view that holds an opaque node', (_name, owner) => {
  it('is accepted on an unrelated part, and the opaque node stays', () => {
    const result = checkPatch({
      request: patchRequestOf({
        ops: [
          { op: 'replace', id: 'status', with: { type: 'text', id: 'status', content: 'done' } },
        ],
        owner,
      }),
      held: heldViewWithOpaque(owner),
    });

    expect(result.ok).toBe(true);
    expect(JSON.stringify(result.ok && result.checked.root)).toContain('future-chart');
  });
});
