import { EXTENDED_COMPONENT_TYPES } from '@sheavly/protocol/view/component.constants';
import { CATALOGUE } from '@sheavly/protocol/view/catalogue.constants';
import type { Fixture } from './conformance.types.js';

/**
 * What is wrong with how `fixtures` cover `entries` (the names of the catalogue's components):
 * an entry no fixture's `covers` names, and a `covers` name that is neither an entry, a reserved
 * extended component nor a rule (`<group>/<rule>`), which a typo would otherwise hide. One line
 * each, naming the entry or the fixture; empty when the suite covers the catalogue.
 */
export function coverageProblems(params: {
  entries: readonly string[];
  fixtures: readonly Fixture[];
}): string[] {
  const { entries, fixtures } = params;
  const covered = new Set(fixtures.flatMap(({ covers }) => covers));
  const known = new Set<string>([...entries, ...EXTENDED_COMPONENT_TYPES]);
  const uncovered = entries
    .filter((entry) => !covered.has(entry))
    .map((entry) => `${entry} is a catalogue entry that no fixture covers`);
  const unknown = fixtures.flatMap(({ name, covers }) =>
    covers
      .filter((cover) => !cover.includes('/') && !known.has(cover))
      .map(
        (cover) =>
          `${name} covers ${cover}, which is not a catalogue entry (a rule is <group>/<rule>)`,
      ),
  );

  return [...uncovered, ...unknown];
}

/**
 * The same check against the catalogue itself: every key of `CATALOGUE`, derived from it and
 * never listed by hand, so a component added to the catalogue without a fixture fails here.
 */
export function catalogueCoverageProblems(fixtures: readonly Fixture[]): string[] {
  return coverageProblems({ entries: Object.keys(CATALOGUE), fixtures });
}
