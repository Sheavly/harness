/**
 * The closing guardrail of the markdown rule. What it enforces: the output of `normaliseView` for
 * every golden fixture, markdown ones included, parses with the wire (`validateView`, which refuses
 * `markdown`), so an authoring shape that a rule forgets to expand fails here; every row of the
 * spec's markdown table has a golden fixture; and the golden file that records those fixtures is
 * the one the newest `CATALOGUE_CHANGELOG` entry names, an entry that says the markdown rule is
 * part of the catalogue.
 *
 * What it does NOT enforce: that a change of the rule changes the changelog's fingerprint (it is
 * of the protocol's schemas, not of this package's rules), so a rule change re-records the golden
 * file under the same entry and review ties it to the entry.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CATALOGUE_CHANGELOG, CATALOGUE_VERSION } from '@sheavly/protocol/view/catalogue.constants';
import { validateView as validateWire } from '@sheavly/protocol/view/view-validate.utils';
import { markdownFixtures } from '../../testing/markdown-fixtures.fake.js';
import { normaliseFixtures } from '../../testing/normalise-fixtures.fake.js';
import { normaliseView } from '../normalise.utils.js';

const GOLDEN = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  'golden',
  `normalised-${String(CATALOGUE_VERSION.major)}.${String(CATALOGUE_VERSION.minor)}.json`,
);

/** What each row of the spec's markdown rule (§4.6) is called in a fixture's name. */
const SPEC_ROWS = [
  'paragraph',
  'headings',
  'nested unordered and ordered lists',
  'fenced code with and without a language',
  'table',
  'block quotes',
  'thematic breaks, hard breaks and soft breaks',
  'links',
  'unsafe and relative link targets',
  'images',
  'raw HTML',
];

const typesIn = (value: unknown) =>
  [...JSON.stringify(value).matchAll(/"type":"([a-z-]+)"/g)].map(([, type]) => type);

describe('the wire never carries markdown', () => {
  it('rejects a markdown component, alone, in a container and in a list', () => {
    const markdown = { type: 'markdown', source: '# x' };

    for (const root of [markdown, { type: 'stack', children: [markdown] }]) {
      expect(validateWire(root).map(({ code }) => code)).toContain('unknown_component');
    }

    expect(validateWire({ type: 'list', items: [markdown] }).map(({ code }) => code)).toContain(
      'unknown_component',
    );
  });

  it('is what every accepted fixture parses with, and none of them holds a markdown', () => {
    const accepted = normaliseFixtures().flatMap(({ name, authored }) => {
      const result = normaliseView(authored);

      return result.ok ? [{ name, view: result.view }] : [];
    });

    expect(accepted.length).toBeGreaterThan(markdownFixtures().length / 2);

    for (const { name, view } of accepted) {
      expect(validateWire(view), name).toEqual([]);
      expect(typesIn(view), name).not.toContain('markdown');
    }
  });

  it('is what a markdown refused for its bounds stays: a value, never a tree with markdown in it', () => {
    const refused = markdownFixtures().flatMap(({ name, authored }) => {
      const result = normaliseView(authored);

      return result.ok ? [] : [{ name, issues: result.issues }];
    });

    expect(refused.length).toBeGreaterThan(3);

    for (const { name, issues } of refused) {
      expect(typesIn(issues), name).not.toContain('markdown');
      expect(JSON.stringify(issues), name).toMatch(/root\.children\.\d/);
    }
  });
});

describe('the golden fixtures of the markdown rule', () => {
  it('has a fixture for every row of the spec’s markdown rule, accepted, and a refusal of each bound', () => {
    const names = markdownFixtures().map(({ name }) => name);

    for (const row of SPEC_ROWS) {
      expect(
        names.some((name) => name.includes(row)),
        row,
      ).toBe(true);
    }

    for (const bound of ['20,000', 'view size', 'depth', 'columns', 'nesting', 'wrong shape']) {
      expect(
        names.some((name) => name.startsWith('refusal:') && name.includes(bound)),
        bound,
      ).toBe(true);
    }
  });

  it('are recorded in the golden file of the current catalogue, for the newest changelog entry', () => {
    const recorded = JSON.parse(readFileSync(GOLDEN, 'utf8')) as {
      changelogFingerprint: string;
      fixtures: Record<string, unknown>;
    };

    expect(recorded.changelogFingerprint).toBe(CATALOGUE_CHANGELOG.at(-1)?.fingerprint);

    for (const { name } of markdownFixtures()) {
      expect(recorded.fixtures, name).toHaveProperty([name]);
    }
  });

  it('are part of the catalogue’s release notes: the newest entry says the markdown rule is in it', () => {
    expect(CATALOGUE_CHANGELOG.at(-1)?.summary).toMatch(/markdown.*never on the wire/);
    expect(CATALOGUE_CHANGELOG.at(-1)?.summary).toContain('golden fixtures');
  });

  it('are in the set that the golden test records, each name once', () => {
    const all = normaliseFixtures().map(({ name }) => name);

    for (const { name } of markdownFixtures()) {
      expect(all.filter((one) => one === name)).toHaveLength(1);
    }
  });
});
