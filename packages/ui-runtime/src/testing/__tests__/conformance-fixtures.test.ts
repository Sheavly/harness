/**
 * What this enforces: the fixtures are plain data a UI of any language can run. They survive a
 * JSON round trip unchanged, `conformance-fixtures.json` (the file such a UI reads, shipped with
 * the package) is the generator's exact output, text for text, and the text UI passes them when it reads them from
 * that file. What it does NOT enforce: that the expectations are right for a UI other than the
 * text one: that is what each UI's own run of the suite shows.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CORE_COMPONENT_TYPES } from '@sheavly/protocol/view/component.constants';
import type { Fixture } from '../../conformance/conformance.types.js';
import { conformanceFixtures } from '../conformance-fixtures.fake.js';
import { conformanceFixturesJson } from '../conformance-json.fake.js';
import { conformanceResults } from '../conformance-run.fake.js';
import { mountText } from '../conformance-text.fake.js';

const JSON_FILE = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../conformance-fixtures.json',
);
const HINT = 'run `npm run fixtures -w @sheavly/ui-runtime` to rewrite conformance-fixtures.json';

const fromFile = () => JSON.parse(readFileSync(JSON_FILE, 'utf8')) as Fixture[];

describe('the conformance fixtures as data', () => {
  it('is a new array each call, so a test cannot change what another reads', () => {
    const first = conformanceFixtures();

    first.pop();

    expect(conformanceFixtures().length).toBeGreaterThan(first.length);
  });

  it('names each fixture once, as <group>/<case>', () => {
    const names = conformanceFixtures().map(({ name }) => name);

    expect(new Set(names).size).toBe(names.length);
    expect(names.every((name) => /^[a-z0-9]+\/[A-Za-z0-9-]+$/.test(name))).toBe(true);
  });

  it('says what each one covers and expects something visible', () => {
    for (const fixture of conformanceFixtures()) {
      expect(fixture.covers.length, fixture.name).toBeGreaterThan(0);
      expect(fixture.expect.text.length, fixture.name).toBeGreaterThan(0);
    }
  });

  it('has an order that can fail: absent, or two or more entries of two or more characters', () => {
    for (const { name, expect: expectation } of conformanceFixtures()) {
      const { order } = expectation;

      if (order === undefined) continue;

      expect(order.length, name).toBeGreaterThanOrEqual(2);
      expect(
        order.filter((entry) => entry.length < 2),
        name,
      ).toEqual([]);
    }
  });

  it('has a fixture for every core component, named core/<type>', () => {
    const names = conformanceFixtures().map(({ name }) => name);

    for (const type of CORE_COMPONENT_TYPES) expect(names).toContain(`core/${type}`);
  });

  it('is JSON: a round trip changes nothing, undefined included', () => {
    const fixtures = conformanceFixtures();

    expect(JSON.parse(JSON.stringify(fixtures))).toEqual(fixtures);
    expect(JSON.stringify(fixtures)).not.toContain('undefined');
  });

  it('keeps a hostile __proto__ key as an own key through JSON', () => {
    const fixture = conformanceFixtures().find(({ name }) => name === 'injection/prototype-key');
    const input = JSON.parse(JSON.stringify(fixture)) as { input: { root: object } };

    expect(Object.hasOwn(input.input.root, '__proto__')).toBe(true);
  });
});

describe('conformance-fixtures.json, for a UI that is not TypeScript', () => {
  it(`is the generator's exact output, key order and formatting included (${HINT})`, () => {
    expect(readFileSync(JSON_FILE, 'utf8')).toBe(conformanceFixturesJson());
  });

  it('is run by the text UI the same way: every fixture read from the file passes', () => {
    const results = conformanceResults({ mount: mountText, fixtures: fromFile() });

    expect(results.filter(({ problems }) => problems.length > 0)).toEqual([]);
    expect(results.length).toBe(conformanceFixtures().length);
  });
});
