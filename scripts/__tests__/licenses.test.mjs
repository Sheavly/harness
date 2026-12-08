import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { findLicenseProblems, isAllowedLicense, licenseProblems } from '../licenses.mjs';

/** A lock with one workspace, `app`, and the packages `deps` lists under node_modules. */
function lockWith(deps) {
  const packages = {
    '': { name: 'root' },
    app: {
      name: 'app',
      dependencies: Object.fromEntries(Object.keys(deps.top).map((n) => [n, '*'])),
    },
  };

  for (const [name, entry] of Object.entries(deps.top)) packages[`node_modules/${name}`] = entry;

  for (const [key, entry] of Object.entries(deps.nested ?? {})) packages[key] = entry;

  return { packages };
}

describe('the license allowlist', () => {
  it.each([
    'MIT',
    'Apache-2.0',
    'BSD-3-Clause',
    '(MIT OR CC0-1.0)',
    'GPL-3.0 OR MIT',
    'MIT AND ISC',
    'GPL-3.0 AND MIT OR ISC',
    '(MIT OR GPL-3.0) AND (ISC OR AGPL-3.0)',
  ])('allows %s', (license) => expect(isAllowedLicense(license)).toBe(true));

  it.each([
    'GPL-3.0-only',
    'AGPL-3.0',
    'LGPL-3.0-only',
    'SSPL-1.0',
    'UNLICENSED',
    'MIT AND GPL-2.0',
    'MIT AND (GPL-2.0 OR AGPL-3.0)',
    'MIT OR',
    '(MIT',
    '',
  ])('refuses %s', (license) => expect(isAllowedLicense(license)).toBe(false));
});

describe('the license problems of a lock', () => {
  it('accepts a closure of permissive licenses', () => {
    const lock = lockWith({ top: { a: { version: '1.0.0', license: 'MIT' } } });

    expect(licenseProblems({ lock, workspaceDirs: ['app'] })).toEqual([]);
  });

  it('names a package with a license outside the list, and one with none', () => {
    const lock = lockWith({
      top: {
        copyleft: { version: '2.1.0', license: 'GPL-3.0-only' },
        unknown: { version: '0.1.0' },
      },
    });
    const problems = licenseProblems({ lock, workspaceDirs: ['app'] });

    expect(problems).toHaveLength(2);
    expect(problems.join('\n')).toMatch(/copyleft@2\.1\.0 is GPL-3\.0-only/u);
    expect(problems.join('\n')).toMatch(/unknown@0\.1\.0 declares no license/u);
  });

  it('follows transitive dependencies, nested ones included', () => {
    const lock = lockWith({
      top: { a: { version: '1.0.0', license: 'MIT', dependencies: { b: '*' } } },
      nested: { 'node_modules/a/node_modules/b': { version: '3.0.0', license: 'AGPL-3.0-only' } },
    });

    expect(licenseProblems({ lock, workspaceDirs: ['app'] })).toEqual([
      expect.stringContaining('b@3.0.0 is AGPL-3.0-only'),
    ]);
  });

  it('follows optional dependencies and skips ones that are not installed', () => {
    const lock = lockWith({
      top: {
        a: { version: '1.0.0', license: 'MIT', optionalDependencies: { native: '*', absent: '*' } },
        native: { version: '1.0.0', license: 'LGPL-3.0-only' },
      },
    });

    expect(licenseProblems({ lock, workspaceDirs: ['app'] })).toEqual([
      expect.stringContaining('native@1.0.0 is LGPL-3.0-only'),
    ]);
  });

  it('does not look at a package no listed workspace needs, which is how tooling is left out', () => {
    const lock = lockWith({ top: { a: { version: '1.0.0', license: 'MIT' } } });

    lock.packages['node_modules/linter'] = { version: '1.0.0', license: 'LGPL-3.0-only' };

    expect(licenseProblems({ lock, workspaceDirs: ['app'] })).toEqual([]);
  });

  it('follows a workspace link to its own dependencies and does not mistake it for a package', () => {
    const lock = lockWith({ top: {} });

    lock.packages['node_modules/@s/lib'] = { resolved: 'lib', link: true };
    lock.packages.lib = { name: '@s/lib', dependencies: { z: '*' } };
    lock.packages.app.dependencies = { '@s/lib': '*' };
    lock.packages['node_modules/z'] = { version: '1.0.0', license: 'SSPL-1.0' };

    expect(licenseProblems({ lock, workspaceDirs: ['app'] })).toEqual([
      expect.stringContaining('z@1.0.0 is SSPL-1.0'),
    ]);
  });
});

describe('the exception for sharp’s prebuilt binaries', () => {
  const problemsOf = (name, license) =>
    licenseProblems({
      lock: lockWith({ top: { [name]: { version: '1.0.0', license } } }),
      workspaceDirs: ['app'],
    });

  it.each([
    ['@img/sharp-libvips-linux-x64', 'LGPL-3.0-or-later'],
    ['@img/sharp-libvips-linuxmusl-arm64', 'LGPL-3.0-or-later'],
    ['@img/sharp-libvips-darwin-arm64', 'LGPL-3.0-or-later'],
    ['@img/sharp-linux-x64', 'Apache-2.0 AND LGPL-3.0-or-later'],
    ['@img/sharp-win32-ia32', 'Apache-2.0 AND LGPL-3.0-or-later'],
    ['@img/sharp-wasm32', 'Apache-2.0 AND LGPL-3.0-or-later AND MIT'],
  ])('allows %s as %s', (name, license) => expect(problemsOf(name, license)).toEqual([]));

  it.each([
    ['another package', 'some-lib', 'LGPL-3.0-or-later'],
    ['a look-alike name', '@img/sharp-evil', 'LGPL-3.0-or-later'],
    ['a look-alike scope', '@imgs/sharp-linux-x64', 'LGPL-3.0-or-later'],
    [
      'a platform name with a suffix that is not one',
      '@img/sharp-linux-x64/extra',
      'LGPL-3.0-or-later',
    ],
    ['the stricter LGPL id, which was not reviewed', '@img/sharp-linux-x64', 'LGPL-3.0-only'],
    ['a copyleft license of the same package', '@img/sharp-libvips-linux-x64', 'GPL-3.0-only'],
    [
      'one more copyleft license beside the excepted one',
      '@img/sharp-linux-x64',
      'LGPL-3.0-or-later AND GPL-2.0',
    ],
  ])('still refuses %s', (_, name, license) => {
    expect(problemsOf(name, license)).toHaveLength(1);
  });

  it('is not a way to allow the license anywhere else', () => {
    expect(isAllowedLicense('LGPL-3.0-or-later')).toBe(false);
    expect(isAllowedLicense('LGPL-3.0-or-later', ['LGPL-3.0-or-later'])).toBe(true);
  });
});

describe('peer dependencies', () => {
  it('follows a peer that is not optional and skips one marked optional', () => {
    const lock = lockWith({
      top: {
        a: {
          version: '1.0.0',
          license: 'MIT',
          peerDependencies: { needed: '*', extra: '*' },
          peerDependenciesMeta: { extra: { optional: true } },
        },
        needed: { version: '1.0.0', license: 'GPL-3.0-only' },
        extra: { version: '1.0.0', license: 'SSPL-1.0' },
      },
    });

    // `extra` is in the lock only to prove it is not reached through the optional peer.
    lock.packages.app.dependencies = { a: '*' };

    expect(licenseProblems({ lock, workspaceDirs: ['app'] })).toEqual([
      expect.stringContaining('needed@1.0.0 is GPL-3.0-only'),
    ]);
  });
});

describe('deprecated license fields', () => {
  it('reads `license: { type }` and a `licenses` array without throwing', () => {
    const lock = lockWith({
      top: {
        objectForm: { version: '1.0.0', license: { type: 'MIT' } },
        arrayForm: { version: '1.0.0', licenses: [{ type: 'GPL-3.0-only' }, { type: 'ISC' }] },
        badObject: { version: '1.0.0', license: { type: 'GPL-3.0-only' } },
        junk: { version: '1.0.0', licenses: [42] },
      },
    });
    const problems = licenseProblems({ lock, workspaceDirs: ['app'] }).join('\n');

    expect(problems).toMatch(/badObject@1\.0\.0 is GPL-3\.0-only/u);
    expect(problems).toMatch(/junk@1\.0\.0 declares no license/u);
    expect(problems).not.toMatch(/objectForm|arrayForm/u);
  });
});

describe('a package with a LICENSE file but no license field', () => {
  it('is a problem that says so, and no license is guessed', () => {
    const lock = lockWith({ top: { bare: { version: '1.0.0' } } });
    const problems = licenseProblems({
      lock,
      workspaceDirs: ['app'],
      hasLicenseFile: (key) => key === 'node_modules/bare',
    });

    expect(problems).toEqual([
      expect.stringMatching(
        /bare@1\.0\.0 declares no license in its manifest but ships a LICENSE file/u,
      ),
    ]);
  });
});

describe('overrides', () => {
  const bundled = { license: 'MIT', peerDependencies: {} };

  it('accepts unpdf at the vetted version, whose bundled licenses the override records', () => {
    const lock = lockWith({ top: { unpdf: { version: '2.2.3', ...bundled } } });

    expect(licenseProblems({ lock, workspaceDirs: ['app'] })).toEqual([]);
  });

  it('fails at another version and tells the reviewer to re-vet bundled licenses', () => {
    const lock = lockWith({ top: { unpdf: { version: '2.3.0', ...bundled } } });

    expect(licenseProblems({ lock, workspaceDirs: ['app'] })).toEqual([
      expect.stringMatching(/unpdf@2\.3\.0 .*Re-vet the licenses bundled in this version/u),
    ]);
  });
});

describe('this repo', () => {
  it('ships only permissive licenses: every package its non-tooling workspaces need at run time', () => {
    const root = path.resolve(import.meta.dirname, '..', '..');

    expect(findLicenseProblems({ root })).toEqual([]);
  });
});
