import { defaultClientConditions, defaultServerConditions } from 'vite';
import { describe, expect, it } from 'vitest';
import vitestConfig from '../../vitest.config.ts';

const SOURCE_CONDITION = '@sheavly/source';

// This checks the SHAPE of the config. The real proof that a jsdom test resolves workspace source is
// the jsdom tests of apps/web-ui (`src/testing/__tests__`), which import workspace packages and
// would not load without it.

/** The config vitest builds for a mode: the file exports a function of vitest's env argument. */
function vitestConfigFor(mode) {
  return vitestConfig({ mode, command: 'serve' });
}

describe('the root vitest config resolves workspace packages from source', () => {
  it.each(['test', 'all'])(
    'puts the source condition first for server modules, then the Vite defaults, in mode %s',
    (mode) => {
      const conditions = vitestConfigFor(mode).ssr.resolve.conditions;

      expect(conditions).toEqual([SOURCE_CONDITION, ...defaultServerConditions]);
    },
  );

  it.each(['test', 'all'])(
    'puts the source condition first for client modules too, then the Vite defaults, in mode %s: a test under jsdom is one',
    (mode) => {
      const conditions = vitestConfigFor(mode).resolve.conditions;

      expect(conditions).toEqual([SOURCE_CONDITION, ...defaultClientConditions]);
    },
  );

  it('keeps the source condition ahead of every default, so a package that names both gets its source', () => {
    const { resolve, ssr } = vitestConfigFor('test');

    expect(resolve.conditions.indexOf(SOURCE_CONDITION)).toBe(0);
    expect(ssr.resolve.conditions.indexOf(SOURCE_CONDITION)).toBe(0);
    expect(resolve.conditions.length).toBeGreaterThan(1);
  });
});
