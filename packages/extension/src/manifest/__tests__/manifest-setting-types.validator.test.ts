import { describe, expect, it } from 'vitest';
import { MAX_LIST_SIZE, MAX_TEXT_LENGTH } from '../manifest.constants.js';
import type { SettingType } from '../manifest.types.js';
import { extensionManifestSchema } from '../manifest.validator.js';
import { settingTypeNames } from '../setting-types.utils.js';
import {
  manifestProblems as problems,
  settingDeclaration,
} from '../../testing/manifest-settings.fake.js';

/**
 * A default a manifest accepts for each type, and one it refuses. Typed over every type of the
 * setting-type table, so adding a type to the table fails the compile until it has its samples
 * here, and the loop below then holds the new type to the manifest and the settings file.
 */
const SAMPLES: Record<SettingType, { accepted: unknown; refused: unknown }> = {
  string: { accepted: 'hello', refused: 3 },
  number: { accepted: 3, refused: 'three' },
  boolean: { accepted: false, refused: 'false' },
  'string-list': { accepted: ['a', 'b'], refused: 'a' },
};

const setting = (fields: Record<string, unknown>) =>
  settingDeclaration({ name: 'notes.value', description: 'A value', ...fields });

describe('every setting type of the table', () => {
  it.each(settingTypeNames())('%s is declared with a default of its type and no other', (type) => {
    const { accepted, refused } = SAMPLES[type];

    expect(problems([setting({ type, default: accepted })])).toEqual([]);
    expect(problems([setting({ type, default: refused })]).length).toBeGreaterThan(0);
  });

  it('has a sample for each type, and no sample for a type the table lacks', () => {
    expect(Object.keys(SAMPLES).sort()).toEqual([...settingTypeNames()].sort());
  });

  it('refuses a type the table does not have', () => {
    expect(problems([setting({ type: 'secret', default: 'x' })]).length).toBeGreaterThan(0);
  });
});

describe('a string-list setting', () => {
  const list = (defaultValue: unknown) => setting({ type: 'string-list', default: defaultValue });

  it('may default to an empty list', () => {
    expect(problems([list([])])).toEqual([]);
  });

  it('keeps its default as a frozen list', () => {
    const parsed = extensionManifestSchema.parse({ name: 'notes', settings: [list(['a'])] });
    const declared = parsed.settings[0];

    expect(declared?.default).toEqual(['a']);
    expect(Object.isFrozen(declared?.default)).toBe(true);
  });

  it.each([
    ['a list of numbers', [1]],
    ['a list holding a list', [['a']]],
    ['a list holding null', [null]],
    ['null', null],
    ['an object', { a: 'b' }],
  ])('refuses a default that is %s', (_what, value) => {
    expect(problems([list(value)]).length).toBeGreaterThan(0);
  });

  it('refuses a default over the list cap and one with an item over the text cap', () => {
    expect(problems([list(Array.from({ length: MAX_LIST_SIZE }, () => 'x'))])).toEqual([]);
    expect(
      problems([list(Array.from({ length: MAX_LIST_SIZE + 1 }, () => 'x'))]).length,
    ).toBeGreaterThan(0);
    expect(problems([list(['x'.repeat(MAX_TEXT_LENGTH + 1)])]).length).toBeGreaterThan(0);
  });
});
