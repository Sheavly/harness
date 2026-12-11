import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTING_PRECEDENCE } from '../manifest.constants.js';
import { extensionManifestSchema } from '../manifest.validator.js';
import {
  effectiveLayerOrder,
  layerOrderOf,
  settingPrecedenceNames,
  workspaceOutranksUser,
} from '../setting-precedence.utils.js';
import {
  manifestProblems as problems,
  settingDeclaration as setting,
} from '../../testing/manifest-settings.fake.js';

describe('a setting’s precedence', () => {
  it('defaults to the user’s order, in which a repository never overrides the user', () => {
    const parsed = extensionManifestSchema.parse({ name: 'notes', settings: [setting({})] });

    expect(parsed.settings[0]?.precedence).toBe(DEFAULT_SETTING_PRECEDENCE);
    expect(workspaceOutranksUser(DEFAULT_SETTING_PRECEDENCE)).toBe(false);
  });

  it('refuses a name the layer-order table does not have', () => {
    expect(
      problems([setting({ precedence: 'everyone', scope: 'project' })]).length,
    ).toBeGreaterThan(0);
  });

  it.each(settingPrecedenceNames())(
    '%s is held to what its order allows: a repository may win only on a restricted project setting',
    (precedence) => {
      const restrictedProject = setting({ precedence, scope: 'project', restricted: true });
      const openProject = setting({ precedence, scope: 'project' });
      const user = setting({ precedence });

      expect(problems([restrictedProject])).toEqual([]);

      for (const loose of [openProject, user]) {
        const found = problems([loose]);

        if (workspaceOutranksUser(precedence)) {
          expect(found.join(' ')).toMatch(/must have scope "project" and be restricted/);
        } else {
          expect(found.join(' ')).not.toMatch(/precedence/);
        }
      }
    },
  );

  it.each(settingPrecedenceNames())(
    '%s lists every layer exactly once, so workspaceOutranksUser judges the whole order',
    (precedence) => {
      expect([...layerOrderOf(precedence)].sort()).toEqual(['global', 'profile', 'workspace']);
    },
  );

  it.each([
    ['not project', { scope: 'user' as const, restricted: false }],
    ['project but not restricted', { scope: 'project' as const, restricted: false }],
  ])(
    'reads a workspace-first claim in the default order when the setting is %s, whatever an unsealed extension says',
    (_why, claim) => {
      expect(effectiveLayerOrder({ precedence: 'workspace', ...claim })).toEqual(
        layerOrderOf(DEFAULT_SETTING_PRECEDENCE),
      );
    },
  );

  it('reads the workspace first for a restricted project setting', () => {
    expect(
      effectiveLayerOrder({ precedence: 'workspace', scope: 'project', restricted: true })[0],
    ).toBe('workspace');
  });

  it('reads the workspace first when it declares "workspace", and last when it declares "user"', () => {
    expect(workspaceOutranksUser('workspace')).toBe(true);
    expect(workspaceOutranksUser('user')).toBe(false);
  });
});
