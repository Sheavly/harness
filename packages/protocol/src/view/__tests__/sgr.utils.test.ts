import { describe, expect, it } from 'vitest';
import { sgrToRuns } from '../sgr.utils.js';
import { sgrFixtures } from '../testing/sgr-fixtures.fake.js';
import { sgrHostileFixtures } from '../testing/sgr-hostile-fixtures.fake.js';
import { sgrInvisibleFixtures } from '../testing/sgr-invisible-fixtures.fake.js';
import { sgrStripFixtures } from '../testing/sgr-strip-fixtures.fake.js';

const SGR_FIXTURES = sgrFixtures();
const SGR_HOSTILE_FIXTURES = [...sgrHostileFixtures(), ...sgrInvisibleFixtures()];
const SGR_STRIP_FIXTURES = sgrStripFixtures();

describe('sgrToRuns fixtures', () => {
  it.each(SGR_FIXTURES)('sgr mode: $name', ({ input, mode, expected }) => {
    expect(sgrToRuns({ text: input, mode })).toEqual(expected);
  });

  it.each(SGR_HOSTILE_FIXTURES)('sgr mode removal: $name', ({ input, mode, expected }) => {
    expect(sgrToRuns({ text: input, mode })).toEqual(expected);
  });

  it.each(SGR_STRIP_FIXTURES)('$name', ({ input, mode, expected }) => {
    expect(sgrToRuns({ text: input, mode })).toEqual(expected);
  });
});

describe('sgrToRuns modes', () => {
  it('strip mode gives the text of the sgr mode runs for every fixture', () => {
    for (const { input } of [...SGR_FIXTURES, ...SGR_HOSTILE_FIXTURES]) {
      const styled = sgrToRuns({ text: input, mode: 'sgr' })
        .map((run) => run.text)
        .join('');
      const plain = sgrToRuns({ text: input, mode: 'strip' })
        .map((run) => run.text)
        .join('');

      expect(plain).toBe(styled);
    }
  });

  it('never puts an href in any result', () => {
    for (const { input, mode } of SGR_HOSTILE_FIXTURES) {
      expect(JSON.stringify(sgrToRuns({ text: input, mode }))).not.toContain('href');
    }
  });
});
