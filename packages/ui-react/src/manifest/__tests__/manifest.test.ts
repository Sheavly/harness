import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** What no section of the binding's manifest may list: a renderer, or the transport. */
const TIED_PACKAGES = ['react-dom', 'ink', '@sheavly/client'];
const SECTIONS = ['dependencies', 'devDependencies', 'peerDependencies'];
/** What only the `./testing/*` fakes import: a dev dependency, or a peer that is marked optional. */
const TEST_ONLY_PACKAGES = ['react-test-renderer', 'vitest'];

/** A section of a manifest (`dependencies`), or nothing when it is missing or not an object. */
function sectionOf(params: { manifest: unknown; section: string }): Record<string, unknown> {
  const { manifest, section } = params;

  if (typeof manifest !== 'object' || manifest === null) return {};

  const value: unknown = Reflect.get(manifest, section);

  return typeof value === 'object' && value !== null
    ? Object.fromEntries(Object.entries(value))
    : {};
}

/** Whether an entry of `peerDependenciesMeta` marks its peer optional. */
function isOptional(entry: unknown): boolean {
  return typeof entry === 'object' && entry !== null && Reflect.get(entry, 'optional') === true;
}

/**
 * What is wrong with the manifest of a React binding: `react` must be a peer dependency (the app
 * owns the one copy of React the hooks run against, so a dependency would install a second) and
 * never a dependency, and no section may list a renderer or the client. What the testing fakes
 * import (`react-test-renderer`, `vitest`) may be a dev dependency or an OPTIONAL peer, never a
 * dependency or a required peer, so an app that never imports the fakes installs neither. Takes
 * any value, so a test can hand it a manifest it made up.
 */
function bindingManifestProblems(manifest: unknown): string[] {
  const peer = sectionOf({ manifest, section: 'peerDependencies' });
  const direct = sectionOf({ manifest, section: 'dependencies' });
  const meta = sectionOf({ manifest, section: 'peerDependenciesMeta' });
  const problems: string[] = [];

  if (typeof peer.react !== 'string') problems.push('react is not a peer dependency');

  if (Object.hasOwn(direct, 'react')) problems.push('react is a dependency, not only a peer');

  for (const name of TEST_ONLY_PACKAGES) {
    if (Object.hasOwn(direct, name)) problems.push(`${name} is in dependencies`);

    if (Object.hasOwn(peer, name) && !isOptional(meta[name])) {
      problems.push(`${name} is a required peer dependency`);
    }
  }

  for (const section of SECTIONS) {
    for (const name of TIED_PACKAGES) {
      if (Object.hasOwn(sectionOf({ manifest, section }), name)) {
        problems.push(`${name} is in ${section}`);
      }
    }
  }

  return problems;
}

describe('the check on a React binding’s manifest', () => {
  const sound = {
    dependencies: { '@sheavly/ui-runtime': '^0.0.0' },
    devDependencies: { react: '^19.3.1' },
    peerDependencies: { react: '^19' },
  };

  it('accepts a peer react, also installed as a dev dependency for tests', () => {
    expect(bindingManifestProblems(sound)).toEqual([]);
  });

  it('refuses a manifest with no peer dependency on react', () => {
    expect(bindingManifestProblems({ ...sound, peerDependencies: {} })).toEqual([
      'react is not a peer dependency',
    ]);
    expect(bindingManifestProblems({ dependencies: {} })).toEqual([
      'react is not a peer dependency',
    ]);
  });

  it('refuses react as a dependency, which would install a second copy', () => {
    expect(bindingManifestProblems({ ...sound, dependencies: { react: '^19.3.1' } })).toEqual([
      'react is a dependency, not only a peer',
    ]);
  });

  it('accepts the testing packages as dev dependencies and as optional peers', () => {
    expect(
      bindingManifestProblems({
        ...sound,
        devDependencies: { react: '^19.3.1', vitest: '^5', 'react-test-renderer': '^19' },
      }),
    ).toEqual([]);
    expect(
      bindingManifestProblems({
        ...sound,
        peerDependencies: { react: '^19', 'react-test-renderer': '^19', vitest: '^5' },
        peerDependenciesMeta: {
          'react-test-renderer': { optional: true },
          vitest: { optional: true },
        },
      }),
    ).toEqual([]);
  });

  it.each(TEST_ONLY_PACKAGES)(
    'refuses %s as a required peer, or with the meta not true',
    (name) => {
      const peerDependencies = { react: '^19', [name]: '^19' };

      expect(bindingManifestProblems({ ...sound, peerDependencies })).toEqual([
        `${name} is a required peer dependency`,
      ]);
      expect(
        bindingManifestProblems({
          ...sound,
          peerDependencies,
          peerDependenciesMeta: { [name]: { optional: 'yes' } },
        }),
      ).toEqual([`${name} is a required peer dependency`]);
    },
  );

  it.each(TEST_ONLY_PACKAGES)('refuses %s as a dependency', (name) => {
    expect(
      bindingManifestProblems({ ...sound, dependencies: { ...sound.dependencies, [name]: '^19' } }),
    ).toEqual([`${name} is in dependencies`]);
  });

  it.each(TIED_PACKAGES.flatMap((name) => SECTIONS.map((section) => [name, section] as const)))(
    'refuses %s in %s',
    (name, section) => {
      expect(
        bindingManifestProblems({
          ...sound,
          [section]: { ...sectionOf({ manifest: sound, section }), [name]: '*' },
        }),
      ).toEqual([`${name} is in ${section}`]);
    },
  );

  it.each([[null], ['a manifest'], [42], [[]], [{ peerDependencies: 'react' }]])(
    'refuses what is not a manifest (%j) without throwing',
    (manifest) => {
      expect(bindingManifestProblems(manifest)).toContain('react is not a peer dependency');
    },
  );
});

describe('the manifest of @sheavly/ui-react', () => {
  it('holds: react is a peer dependency, the testing packages are optional, no renderer and no client', () => {
    const manifest: unknown = JSON.parse(
      readFileSync(new URL('../../../package.json', import.meta.url), 'utf8'),
    );

    expect(bindingManifestProblems(manifest)).toEqual([]);
  });
});
