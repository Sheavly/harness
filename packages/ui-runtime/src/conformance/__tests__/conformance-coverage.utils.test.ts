/**
 * What this enforces: every entry of `CATALOGUE` (read from it, never listed here) is named by the
 * `covers` of some conformance fixture, so a component added to the catalogue fails this until a
 * fixture exercises it, and a `covers` that names no entry (a typo) fails too. What it does NOT
 * enforce: that a fixture's `expect` really checks the component it says it covers; that is for
 * review, and for the meta-test that a broken adapter fails named fixtures.
 */
import { describe, expect, it } from 'vitest';
import { CATALOGUE } from '@sheavly/protocol/view/catalogue.constants';
import { conformanceFixtures } from '../../testing/conformance-fixtures.fake.js';
import type { Fixture } from '../conformance.types.js';
import { catalogueCoverageProblems, coverageProblems } from '../conformance-coverage.utils.js';

const ENTRIES = Object.keys(CATALOGUE);

const without = (fixtures: Fixture[], entry: string) =>
  fixtures.filter(({ covers }) => !covers.includes(entry));

describe('the conformance fixtures cover the catalogue', () => {
  it('names every catalogue entry in some fixture’s covers', () => {
    expect(ENTRIES.length).toBeGreaterThanOrEqual(16);
    expect(catalogueCoverageProblems(conformanceFixtures())).toEqual([]);
  });
});

describe('the coverage check fails when a fixture set leaves an entry out', () => {
  it.each(ENTRIES)('reports %s by name when no fixture covers it', (entry) => {
    // A fixture that covers it may cover others too (a divider's has a stack): those go with it.
    const remaining = without(conformanceFixtures(), entry);
    const gone = ENTRIES.filter((each) => !remaining.some(({ covers }) => covers.includes(each)));
    const problems = catalogueCoverageProblems(remaining);

    expect(gone).toContain(entry);
    expect(problems).toEqual(
      gone.map((each) => `${each} is a catalogue entry that no fixture covers`),
    );
  });

  it('reports every entry of an empty suite, in the catalogue’s order', () => {
    expect(catalogueCoverageProblems([])).toEqual(
      ENTRIES.map((entry) => `${entry} is a catalogue entry that no fixture covers`),
    );
  });

  it('reports a new catalogue entry that has no fixture, by name', () => {
    const problems = coverageProblems({
      entries: [...ENTRIES, 'sparkline'],
      fixtures: conformanceFixtures(),
    });

    expect(problems).toEqual(['sparkline is a catalogue entry that no fixture covers']);
  });

  it('reports a covers that names no entry, naming the fixture, so a typo cannot hide a gap', () => {
    const [first, ...rest] = conformanceFixtures();
    const typo = first && { ...first, covers: [...first.covers, 'tabel'] };
    const problems = coverageProblems({
      entries: ENTRIES,
      fixtures: typo ? [typo, ...rest] : rest,
    });

    expect(problems).toEqual([
      `${first?.name ?? ''} covers tabel, which is not a catalogue entry (a rule is <group>/<rule>)`,
    ]);
  });

  it('accepts a rule name and a reserved extended component in covers', () => {
    const fixture: Fixture = {
      name: 'group/case',
      covers: ['patch/replace', 'row'],
      input: { kind: 'tree', root: {} },
      expect: { text: ['x'] },
    };

    expect(coverageProblems({ entries: [], fixtures: [fixture] })).toEqual([]);
  });
});
