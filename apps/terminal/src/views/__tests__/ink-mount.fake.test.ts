import { describe, expect, it } from 'vitest';
import { minimalReactCatalogue } from '@sheavly/ui-react/testing/minimal-react-catalogue.fake';
import { conformanceFixtures } from '@sheavly/ui-runtime/testing/conformance-fixtures.fake';
import { checkFixture, runConformance } from '@sheavly/ui-runtime/testing/conformance-run.fake';
import { columnsOfWidthClass, mountInkWith } from '../testing/ink-mount.fake.js';

const attribution = conformanceFixtures().filter(({ name }) => name.startsWith('attribution/'));

// A label of 125 cells (the awkward-title fixture) cannot sit on one row of a `medium` surface,
// and Ink would break it inside a word; the fixtures are drawn wide enough to read it whole.
const WIDE_ENOUGH = 200;

describe('the terminal mount through the real binding', () => {
  runConformance({
    name: 'terminal frame with the minimal React catalogue',
    fixtures: attribution,
    mount: mountInkWith({
      catalogue: minimalReactCatalogue(),
      bareStrings: true,
      columns: () => WIDE_ENOUGH,
    }),
  });

  it('has the attribution fixtures to run', () => {
    expect(attribution.length).toBeGreaterThanOrEqual(5);
  });

  it('fails a frame that does not draw the owner', () => {
    const [fixture] = attribution;
    const mount = mountInkWith({
      catalogue: minimalReactCatalogue(),
      bareStrings: true,
      frame: ({ children }) => children,
    });

    expect(fixture && checkFixture({ fixture, mount }).problems).not.toEqual([]);
  });

  it('lays a fixture out in the columns of its width class', () => {
    expect([
      columnsOfWidthClass('narrow'),
      columnsOfWidthClass(undefined),
      columnsOfWidthClass('wide'),
    ]).toEqual([50, 80, 120]);
  });
});
