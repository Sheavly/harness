/**
 * What this enforces: the output of `normaliseView` for a fixed set of authored inputs is recorded
 * in a file keyed by the catalogue minor (`golden/normalised-<major>.<minor>.json`), so a changed
 * output fails here until the file is re-recorded (`npx vitest run -u normalise-golden` in
 * `packages/ui`; in CI `toMatchFileSnapshot` never writes), and a golden file must match a
 * catalogue version of the changelog and that entry's fingerprint.
 *
 * What it does NOT enforce: the fingerprint is of the protocol's view SCHEMAS, not of this
 * package's rules, so a change to a rule that alters output without a schema change needs no
 * changelog entry here, and `-u` re-records it silently. Review is what ties a normaliser-only
 * change to a changelog entry.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CATALOGUE_CHANGELOG, CATALOGUE_VERSION } from '@sheavly/protocol/view/catalogue.constants';
import { normaliseFixtures } from '../../testing/normalise-fixtures.fake.js';
import { normaliseView } from '../normalise.utils.js';

const GOLDEN_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'golden');
const GOLDEN_FILE = /^normalised-(\d+)\.(\d+)\.json$/;

const goldenName = (version: { major: number; minor: number }) =>
  `normalised-${String(version.major)}.${String(version.minor)}.json`;

/** What is recorded: the catalogue it was recorded for and, per fixture name, the output. */
function recording(): string {
  const newest = CATALOGUE_CHANGELOG.at(-1);

  return `${JSON.stringify(
    {
      catalogue: CATALOGUE_VERSION,
      changelogFingerprint: newest?.fingerprint,
      fixtures: Object.fromEntries(
        normaliseFixtures().map(({ name, authored }) => [name, normaliseView(authored)]),
      ),
    },
    null,
    2,
  )}\n`;
}

describe('the golden output of normaliseView, by catalogue minor', () => {
  it('has a golden file for the current catalogue version (record it with `vitest -u`)', () => {
    const file = path.join(GOLDEN_DIR, goldenName(CATALOGUE_VERSION));

    expect(existsSync(file), `missing ${goldenName(CATALOGUE_VERSION)}`).toBe(true);
  });

  it('records the normalised output of every fixture: a changed output fails until re-recorded with `vitest -u`', async () => {
    await expect(recording()).toMatchFileSnapshot(
      path.join(GOLDEN_DIR, goldenName(CATALOGUE_VERSION)),
    );
  });

  it('keeps a golden file only for a catalogue version the changelog has, with that entry’s fingerprint', () => {
    const files = readdirSync(GOLDEN_DIR).filter((file) => GOLDEN_FILE.test(file));

    expect(files.length).toBeGreaterThan(0);

    for (const file of files) {
      const recorded = JSON.parse(readFileSync(path.join(GOLDEN_DIR, file), 'utf8')) as {
        catalogue: { major: number; minor: number };
        changelogFingerprint: string;
      };
      const entry = CATALOGUE_CHANGELOG.find(
        ({ version }) =>
          version.major === recorded.catalogue.major && version.minor === recorded.catalogue.minor,
      );

      expect(goldenName(recorded.catalogue), file).toBe(file);
      expect(entry, `${file} has no CATALOGUE_CHANGELOG entry`).toBeDefined();
      expect(recorded.changelogFingerprint, `${file} was recorded for another catalogue`).toBe(
        entry?.fingerprint,
      );
    }
  });

  it('covers accepted and refused inputs, each name once', () => {
    const fixtures = normaliseFixtures();
    const outcomes = fixtures.map(({ authored }) => normaliseView(authored).ok);

    expect(new Set(fixtures.map(({ name }) => name)).size).toBe(fixtures.length);
    expect(outcomes).toContain(true);
    expect(outcomes).toContain(false);
  });
});
