import { CATALOGUE_STATUSES } from '../component.constants.js';
import type { CatalogueEntry } from '../view.types.js';

type Cases = { name: string; component: unknown; expected: string }[];
type Fixtures = Record<string, Cases>;

/** What is wrong with an entry's own fields: its type, tier, status and since. */
function fieldProblems(params: { type: string; entry: Partial<CatalogueEntry> }): string[] {
  const { type, entry } = params;
  const problems: string[] = [];

  if (entry.type !== type) problems.push(`${type}: the entry's type is not ${type}`);

  if (entry.tier !== 'core' && entry.tier !== 'extended') {
    problems.push(`${type}: tier must be 'core' or 'extended'`);
  }

  if (!entry.status || !(CATALOGUE_STATUSES as readonly string[]).includes(entry.status)) {
    problems.push(`${type}: add a status (stable, proposed or deprecated)`);
  }

  if (!entry.since || !/^\d+\.\d+$/.test(entry.since)) {
    problems.push(`${type}: add since, the catalogue version it appeared in, as 'major.minor'`);
  }

  return problems;
}

/** What is wrong with an entry's schema and its `viewText` fixtures. */
function fixtureProblems(params: {
  type: string;
  entry: Partial<CatalogueEntry>;
  cases: Cases;
}): string[] {
  const { type, entry, cases } = params;
  const { schema } = entry;
  const problems: string[] = [];

  if (!schema) problems.push(`${type}: add its wire schema`);

  if (cases.length === 0) {
    problems.push(`${type}: add a viewText fixture (testing/view-text-*-fixtures.fake.ts)`);
  }

  for (const fixture of cases) {
    if (schema && !schema.safeParse(fixture.component).success) {
      problems.push(`${type}: the schema refuses its viewText fixture '${fixture.name}'`);
    }
  }

  return problems;
}

/**
 * What is wrong with a catalogue, in words that say what to add. An entry needs the type it is
 * listed under, the `core` tier, a known `status`, a `since` of the form `major.minor`, a schema
 * that accepts the component of its `viewText` fixture, and at least one `viewText` fixture.
 * The catalogue test requires this to be empty, and checks the checks with broken catalogues.
 */
export function catalogueProblems(params: {
  catalogue: Record<string, Partial<CatalogueEntry>>;
  fixtures: Fixtures;
}): string[] {
  const { catalogue, fixtures } = params;

  return Object.entries(catalogue).flatMap(([type, entry]) => [
    ...fieldProblems({ type, entry }),
    ...fixtureProblems({ type, entry, cases: fixtures[type] ?? [] }),
  ]);
}
