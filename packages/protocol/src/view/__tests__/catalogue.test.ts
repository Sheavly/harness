import { describe, expect, it } from 'vitest';
import { CATALOGUE, CATALOGUE_VERSION } from '../catalogue.constants.js';
import {
  CORE_COMPONENT_TYPES,
  EXTENDED_COMPONENT_TYPES,
  WIRE_EXTENDED_COMPONENT_TYPES,
} from '../component.constants.js';
import { catalogueProblems } from '../testing/catalogue-check.fake.js';
import { viewTextFixtures } from '../testing/view-text-all-fixtures.fake.js';
import { resolveCore } from '../view-fallback.utils.js';
import { viewText } from '../view-text.utils.js';
import { componentSchema } from '../view-component.validator.js';
import { validateView } from '../view-validate.utils.js';

const fixtures = viewTextFixtures();

describe('CATALOGUE', () => {
  it('lists the core components and the extended ones with a schema, each with a schema, a status, a since and a viewText case', () => {
    expect(Object.keys(CATALOGUE).sort()).toEqual(
      [...CORE_COMPONENT_TYPES, ...WIRE_EXTENDED_COMPONENT_TYPES].sort(),
    );
    expect(catalogueProblems({ catalogue: CATALOGUE, fixtures })).toEqual([]);
  });

  it('marks the first release: every core component is stable and since 1.0', () => {
    for (const type of CORE_COMPONENT_TYPES) {
      expect(CATALOGUE[type]).toMatchObject({ tier: 'core', status: 'stable', since: '1.0' });
    }
  });

  it('lists media as an extended, proposed component since 1.0', () => {
    expect(CATALOGUE.media).toMatchObject({ tier: 'extended', status: 'proposed', since: '1.0' });
  });

  it('is at version 1.0 and no component is newer than the catalogue', () => {
    expect(CATALOGUE_VERSION).toEqual({ major: 1, minor: 0 });

    for (const { since } of Object.values(CATALOGUE)) {
      const [major = 0, minor = 0] = since.split('.').map(Number);

      expect(major * 1000 + minor).toBeLessThanOrEqual(
        CATALOGUE_VERSION.major * 1000 + CATALOGUE_VERSION.minor,
      );
    }
  });

  it('has a schema per entry that accepts exactly its own type', () => {
    for (const [type, entry] of Object.entries(CATALOGUE)) {
      for (const { component } of fixtures[type as keyof typeof fixtures]) {
        expect(entry.schema.safeParse(component).success).toBe(true);
        expect(componentSchema.safeParse(component).success).toBe(true);
      }

      const other = Object.entries(CATALOGUE).find(([name]) => name !== type);
      const foreign = other ? fixtures[other[0] as keyof typeof fixtures][0]?.component : undefined;

      expect(entry.schema.safeParse(foreign).success).toBe(false);
    }
  });

  it('renders every fixture with viewText, an extended one as its degradation', () => {
    for (const type of [...CORE_COMPONENT_TYPES, ...WIRE_EXTENDED_COMPONENT_TYPES]) {
      for (const { component, expected } of fixtures[type]) {
        expect(viewText(componentSchema.parse(component))).toBe(expected);
      }
    }
  });
});

describe('the reserved extended names', () => {
  it('are known but neither core nor in the catalogue yet, but those with a schema', () => {
    expect([...EXTENDED_COMPONENT_TYPES]).toEqual([
      'row',
      'columns',
      'group',
      'badge',
      'metric',
      'tree',
      'tabs',
      'diff',
      'chart',
      'media',
      'embed',
    ]);

    const reserved = EXTENDED_COMPONENT_TYPES.filter(
      (name) => !(WIRE_EXTENDED_COMPONENT_TYPES as readonly string[]).includes(name),
    );

    for (const name of reserved) {
      expect(CORE_COMPONENT_TYPES as readonly string[]).not.toContain(name);
      expect(Object.keys(CATALOGUE)).not.toContain(name);
      expect(componentSchema.parse({ type: name })).toEqual({ type: name });
      expect(validateView({ type: name })).toEqual([{ path: 'root', code: 'unknown_component' }]);
      expect(resolveCore({ type: name })).toMatchObject({ type: 'text', tone: 'muted' });
    }
  });
});

describe('the catalogue check, run on broken catalogues, says what to add', () => {
  const entry = CATALOGUE.text;
  const check = (broken: Record<string, object>, cases = fixtures) =>
    catalogueProblems({ catalogue: broken, fixtures: cases });

  it('reports an entry without a schema', () => {
    const { schema: _schema, ...rest } = entry;

    expect(check({ text: rest })).toEqual(['text: add its wire schema']);
  });

  it('reports an entry without a status, with an unknown one, and without a since', () => {
    const { status: _status, ...noStatus } = entry;
    const { since: _since, ...noSince } = entry;

    expect(check({ text: noStatus })[0]).toMatch(/add a status/);
    expect(check({ text: { ...entry, status: 'beta' } })[0]).toMatch(/add a status/);
    expect(check({ text: noSince })[0]).toMatch(/add since/);
    expect(check({ text: { ...entry, since: 'one' } })[0]).toMatch(/add since/);
  });

  it('reports a core component without a viewText case', () => {
    expect(check({ text: entry }, { ...fixtures, text: [] })).toEqual([
      'text: add a viewText fixture (testing/view-text-*-fixtures.fake.ts)',
    ]);
  });

  it('reports a fixture the schema refuses, a wrong type and a wrong tier', () => {
    const refused = { text: [{ name: 'bad', component: { type: 'text' }, expected: '' }] };

    expect(check({ text: entry }, { ...fixtures, ...refused })).toEqual([
      "text: the schema refuses its viewText fixture 'bad'",
    ]);
    expect(check({ text: { ...entry, type: 'code' } })).toEqual([
      "text: the entry's type is not text",
    ]);
    expect(check({ text: { ...entry, tier: 'optional' } })).toEqual([
      "text: tier must be 'core' or 'extended'",
    ]);
  });
});
