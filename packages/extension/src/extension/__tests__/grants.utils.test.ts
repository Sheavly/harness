import { describe, expect, it } from 'vitest';
import { ExtensionUndeclaredError } from '../../errors/manifest.errors.js';
import { requireGrant } from '../grants.utils.js';

describe('requireGrant', () => {
  it('passes for a grant the manifest lists', () => {
    expect(() =>
      requireGrant({
        extension: 'notes',
        grants: ['task:read', 'output:read'],
        grant: 'task:read',
      }),
    ).not.toThrow();
  });

  it.each([[['task:read']], [[]], [undefined]])(
    'throws an ExtensionUndeclaredError naming the extension and the grant, for grants %j',
    (grants) => {
      const call = () => requireGrant({ extension: 'notes', grants, grant: 'node:control' });

      expect(call).toThrow(ExtensionUndeclaredError);
      expect(call).toThrow(
        expect.objectContaining({
          extension: 'notes',
          use: 'grant',
          undeclared: 'node:control',
        }),
      );
      expect(call).toThrow(/Extension notes uses grant "node:control".*add it to grants/);
    },
  );

  it('matches exactly: a longer grant is not covered by its prefix', () => {
    expect(() =>
      requireGrant({ extension: 'notes', grants: ['task:readable'], grant: 'task:read' }),
    ).toThrow(ExtensionUndeclaredError);
  });
});
