import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { CATALOGUE_CHANGELOG, CATALOGUE_VERSION } from '../catalogue.constants.js';
import { changelogProblems } from '../testing/catalogue-changelog-check.fake.js';
import {
  catalogueFingerprint,
  fingerprintOf,
  viewDefinitions,
  viewsChannelDefinitionNames,
} from '../testing/catalogue-fingerprint.fake.js';

const entry = (minor: number, fingerprint: string) => ({
  version: { major: 1, minor },
  fingerprint,
  summary: `release ${minor}`,
});

describe('the catalogue changelog', () => {
  it('has an entry for the current state of the view schemas, viewText and the SGR rule', () => {
    expect(
      changelogProblems({
        changelog: CATALOGUE_CHANGELOG,
        version: CATALOGUE_VERSION,
        fingerprint: catalogueFingerprint(),
      }),
    ).toEqual([]);
  });

  it('starts at 1.0', () => {
    expect(CATALOGUE_CHANGELOG[0]?.version).toEqual({ major: 1, minor: 0 });
  });
});

describe('the fingerprint', () => {
  it('is the same for the same data whatever the order of keys', () => {
    expect(fingerprintOf({ a: 1, b: { c: [1, 2], d: null } })).toBe(
      fingerprintOf({ b: { d: null, c: [1, 2] }, a: 1 }),
    );
  });

  it('sorts keys by code unit, not by locale', () => {
    // A locale sort puts `a` before `B`; the code-unit order puts `B` first.
    const canonical = '{"B":1,"a":2,"ä":3}';

    expect(fingerprintOf({ ä: 3, a: 2, B: 1 })).toBe(
      createHash('sha256').update(canonical).digest('hex'),
    );
  });

  it('changes when any value, key or array order changes', () => {
    const base = fingerprintOf({ a: 1, b: [1, 2] });

    expect(fingerprintOf({ a: 2, b: [1, 2] })).not.toBe(base);
    expect(fingerprintOf({ a: 1, b: [2, 1] })).not.toBe(base);
    expect(fingerprintOf({ a: 1, c: [1, 2] })).not.toBe(base);
  });

  it('covers the view schemas: a changed schema gives another fingerprint', () => {
    const definitions = viewDefinitions();
    const changed = {
      ...definitions,
      ViewComponent: { ...(definitions.ViewComponent as object), extra: true },
    };

    expect(Object.keys(definitions)).toEqual(
      expect.arrayContaining(['ViewComponent', 'ViewField', 'ViewLinkTarget']),
    );
    expect(fingerprintOf({ schema: changed })).not.toBe(fingerprintOf({ schema: definitions }));
  });
});

describe('the fingerprint’s leaving out of the views channel', () => {
  it('drops exactly the definitions of the channel’s own schemas and no other View… one', () => {
    const names = Object.keys(viewDefinitions());

    expect(viewsChannelDefinitionNames().sort()).toEqual([
      'ViewsChannelEntry',
      'ViewsRecord',
      'ViewsSnapshot',
    ]);

    for (const dropped of viewsChannelDefinitionNames()) expect(names).not.toContain(dropped);

    expect(names).toEqual(expect.arrayContaining(['ViewComponent', 'ViewTextRef']));
  });
});

describe('the changelog check, run on a changed catalogue', () => {
  const version = { major: 1, minor: 0 };

  it('fails when a schema changed and no entry was added, and says what to do', () => {
    const problems = changelogProblems({
      changelog: [entry(0, 'old')],
      version,
      fingerprint: 'new',
    });

    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('Add a NEW entry to CATALOGUE_CHANGELOG');
    expect(problems[0]).toContain("fingerprint: 'new'");
    expect(problems[0]).toContain('minor: 1');
    expect(problems[0]).toContain('CATALOGUE_VERSION to 1.1');
    expect(problems[0]).toContain('npm run schema -w @sheavly/protocol');
    expect(problems[0]).toContain('only for before the first public release');
  });

  it('passes once the entry is added and the version bumped', () => {
    expect(
      changelogProblems({
        changelog: [entry(0, 'old'), entry(1, 'new')],
        version: { major: 1, minor: 1 },
        fingerprint: 'new',
      }),
    ).toEqual([]);
  });

  it('fails when the entry is added but the version is not bumped', () => {
    expect(
      changelogProblems({
        changelog: [entry(0, 'old'), entry(1, 'new')],
        version,
        fingerprint: 'new',
      }),
    ).toEqual(['CATALOGUE_VERSION must equal the version of the newest CATALOGUE_CHANGELOG entry']);
  });

  it('fails an entry that records no change, a version that does not grow and an empty summary', () => {
    expect(
      changelogProblems({
        changelog: [entry(0, 'same'), entry(1, 'same')],
        version: { major: 1, minor: 1 },
        fingerprint: 'same',
      }),
    ).toEqual(['entry 1: records no change (same fingerprint as the entry before it)']);
    expect(
      changelogProblems({
        changelog: [entry(1, 'a'), entry(1, 'b')],
        version: { major: 1, minor: 1 },
        fingerprint: 'b',
      }),
    ).toEqual(['entry 1: the version must be later than the entry before it']);
    expect(
      changelogProblems({
        changelog: [{ ...entry(0, 'a'), summary: ' ' }],
        version,
        fingerprint: 'a',
      }),
    ).toEqual(['entry 0: add a summary']);
  });

  it('fails an empty changelog', () => {
    expect(changelogProblems({ changelog: [], version, fingerprint: 'a' })[0]).toMatch(/is empty/);
  });
});
