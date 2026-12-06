import { describe, expect, it } from 'vitest';
import { heldViewWithOpaque, patchRequestOf } from '../../testing/held-opaque.fake.js';
import { putRequest } from '../../testing/views-world.fake.js';
import { checkPatch, checkPut } from '../views-check.helper.js';

const owners = [
  ['an extension', { by: 'extension', extension: 'build' }],
  ['the harness', { by: 'harness' }],
] as const;

describe.each(owners)('a writer that is %s', (_name, owner) => {
  it.each([
    ['replace', { op: 'replace', id: 'status', with: { type: 'nope', id: 'status' } }],
    ['append', { op: 'append', id: 'root', items: [{ type: 'nope', id: 'extra' }] }],
  ])(
    'is refused with a code when its patch %s brings a type this version does not know',
    (_op, op) => {
      const result = checkPatch({
        request: patchRequestOf({ ops: [op], owner }),
        held: heldViewWithOpaque(owner),
      });

      expect(result).toMatchObject({
        ok: false,
        refusal: { code: 'invalid_view', issues: [{ code: 'unknown_component' }] },
      });
    },
  );

  it('is refused when it puts an unknown type', () => {
    const result = checkPut({
      request: putRequest({ owner, root: { type: 'nope' } }),
      rev: 1,
    });

    expect(result).toMatchObject({
      ok: false,
      refusal: { code: 'invalid_view', issues: [{ code: 'unknown_component' }] },
    });
  });
});
