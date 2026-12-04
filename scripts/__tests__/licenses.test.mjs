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
  it.each(['MIT', 'Apache-2.0', 'BSD-3-Clause', '(MIT OR CC0-1.0)', 'GPL-3.0 OR MIT'])(
    'allows %s',
    (license) => expect(isAllowedLicense(license)).toBe(true),
  );

  it.each([
    'GPL-3.0-only',
    'AGPL-3.0',
    'LGPL-3.0-only',
    'SSPL-1.0',
    'UNLICENSED',
    'MIT AND GPL-2.0',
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

describe('this repo', () => {
  it('ships only permissive licenses: every package its non-tooling workspaces need at run time', () => {
    const root = path.resolve(import.meta.dirname, '..', '..');

    expect(findLicenseProblems({ root })).toEqual([]);
  });
});
