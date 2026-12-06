import { describe, expect, it } from 'vitest';
import { resolveCore } from '../../view/view-fallback.utils.js';
import { viewText } from '../../view/view-text.utils.js';
import { componentIdSchema } from '../../view/view.validator.js';
import { patch, put } from '../testing/views-fixtures.fake.js';
import type { ViewFold } from '../views.types.js';
import { applyViewEntry, emptyViews } from '../views.utils.js';
import { applyPatchOps, locateById } from '../views-ops.utils.js';
import { viewPatchOpSchema } from '../views.validator.js';

const future = {
  type: 'future-gate',
  id: 'gate',
  alt: 'A gate',
  extra: { dropped: true },
  children: [{ type: 'text', id: 'inside', content: 'HIDDEN' }],
  fallback: { type: 'text', id: 'gate-fb', content: 'the fallback' },
};
const root = {
  type: 'stack',
  id: 'root',
  children: [{ type: 'text', id: 'a', content: 'a' }, future],
};

function rootOf(result: ViewFold): unknown {
  if (!result.ok) throw new Error(`refused: ${JSON.stringify(result.refusal)}`);

  return result.views.views[0]?.root;
}

const heldWithFuture = () => {
  const result = applyViewEntry({ views: emptyViews(), entry: put({ root }) });

  if (!result.ok) throw new Error('refused');

  return result.views;
};

describe('the fold keeps a view that holds a component of a type this version does not know', () => {
  it('on a put, as the opaque node its parse made of it, and drops the props it does not read', () => {
    expect(rootOf(applyViewEntry({ views: emptyViews(), entry: put({ root }) }))).toEqual({
      type: 'stack',
      id: 'root',
      children: [
        { type: 'text', id: 'a', content: 'a' },
        {
          type: 'future-gate',
          id: 'gate',
          alt: 'A gate',
          children: [{ type: 'text', id: 'inside', content: 'HIDDEN' }],
          fallback: { type: 'text', id: 'gate-fb', content: 'the fallback' },
        },
      ],
    });
  });

  it('and what it holds degrades to its alt: its children are held, never shown', () => {
    const held = rootOf(applyViewEntry({ views: emptyViews(), entry: put({ root }) }));

    expect(viewText(resolveCore(held))).toBe('a\nthe fallback');
    expect(JSON.stringify(resolveCore(held))).not.toContain('HIDDEN');
  });

  it('on a patch that replaces a component with one of an unknown type, by id', () => {
    const result = applyViewEntry({
      views: heldWithFuture(),
      entry: patch({
        ops: [{ op: 'replace', id: 'a', with: { type: 'future-meter', id: 'a', alt: 'Meter' } }],
      }),
    });

    expect(JSON.stringify(rootOf(result))).toContain('future-meter');
  });

  it('on a patch that addresses an id inside an unknown node: replace, remove and append', () => {
    const replaced = applyViewEntry({
      views: heldWithFuture(),
      entry: patch({
        ops: [
          { op: 'replace', id: 'inside', with: { type: 'text', id: 'inside', content: 'new' } },
        ],
      }),
    });
    const removedChild = applyViewEntry({
      views: heldWithFuture(),
      entry: patch({ ops: [{ op: 'remove', id: 'inside' }] }),
    });
    const appended = applyViewEntry({
      views: heldWithFuture(),
      entry: patch({
        ops: [{ op: 'append', id: 'gate', items: [{ type: 'text', id: 'more', content: 'm' }] }],
      }),
    });

    expect(JSON.stringify(rootOf(replaced))).toContain('"new"');
    expect(JSON.stringify(rootOf(removedChild))).not.toContain('inside');
    expect(JSON.stringify(rootOf(appended))).toContain('"more"');
  });

  it('and refuses a patch whose result breaks a bound, an unknown node or not', () => {
    const result = applyViewEntry({
      views: heldWithFuture(),
      entry: patch({
        ops: [{ op: 'append', id: 'gate', items: [{ type: 'text', id: 'a', content: 'dup' }] }],
      }),
    });

    expect(result).toMatchObject({
      ok: false,
      refusal: { code: 'invalid_view', issues: [{ code: 'duplicate_id' }] },
    });
  });
});

describe('locating and changing what an unknown node holds', () => {
  const op = (value: Record<string, unknown>) => viewPatchOpSchema.parse(value);

  it('finds an id in its children and in its fallback', () => {
    const parsed = rootOf(applyViewEntry({ views: emptyViews(), entry: put({ root }) }));

    for (const id of ['gate', 'inside', 'gate-fb']) {
      expect(locateById({ root: parsed, id: componentIdSchema.parse(id) })).toHaveLength(1);
    }
  });

  it('refuses removing a fallback and appending to a core leaf, but not appending to an unknown node', () => {
    const parsed = rootOf(applyViewEntry({ views: emptyViews(), entry: put({ root }) }));
    const refuse = (value: Record<string, unknown>) => {
      const result = applyPatchOps({ root: parsed, ops: [op(value)] });

      return result.ok ? undefined : result.refusal.code;
    };

    expect(refuse({ op: 'remove', id: 'gate-fb' })).toBe('cannot_remove');
    expect(refuse({ op: 'append', id: 'a', items: [{ type: 'divider' }] })).toBe('cannot_append');
    expect(refuse({ op: 'append', id: 'gate', items: [{ type: 'divider' }] })).toBeUndefined();
    expect(refuse({ op: 'append', id: 'gate', items: [{ id: 'r', cells: {} }] })).toBe(
      'cannot_append',
    );
  });
});
