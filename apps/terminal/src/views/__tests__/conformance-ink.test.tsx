import { describe, expect, it } from 'vitest';
import type { Fixture } from '@sheavly/ui-runtime/conformance/conformance.types';
import { conformanceFixtures } from '@sheavly/ui-runtime/testing/conformance-fixtures.fake';
import { liveFixtures } from '@sheavly/ui-runtime/testing/conformance-live.fake';
import {
  liveConformanceResults,
  runLiveConformance,
} from '@sheavly/ui-runtime/testing/conformance-live-run.fake';
import {
  conformanceResults,
  runConformance,
} from '@sheavly/ui-runtime/testing/conformance-run.fake';
import { columnsOfWidthClass, mountInkWith } from '../testing/ink-mount.fake.js';
import { terminalCatalogue } from '../terminal-catalogue.utils.js';

// The only fixture drawn wider than its width class: its frame label is 125 cells, which no
// `medium` row (80) holds, and Ink would break the label inside a word. A real screen that narrow
// wraps the owner, which the frame test proves; here the kit wants the label read whole.
const AWKWARD_TITLE = 'attribution/awkward-title-follows-the-owner';
const WIDE_ENOUGH = 200;

const columnsOf = (fixture: Fixture) =>
  fixture.name === AWKWARD_TITLE ? WIDE_ENOUGH : columnsOfWidthClass(fixture.widthClass);

const mount = mountInkWith({ catalogue: terminalCatalogue, columns: columnsOf });

// Every fixture of the kit, no override: a feed fixture through the real provider and `Surface`.
runConformance({ name: 'terminal-ink', mount });

// The live fixtures: the lines of a bound log are followed by the mount, as a screen follows them.
runLiveConformance({ name: 'terminal-ink', mount });

describe('the terminal catalogue under the live conformance kit', () => {
  it('passes every live fixture, and there are some', async () => {
    const results = await liveConformanceResults({ mount });

    expect(results.length).toBe(liveFixtures().length);
    expect(results.length).toBeGreaterThan(5);
    expect(results.filter(({ problems }) => problems.length > 0)).toEqual([]);
  });
});

describe('the terminal catalogue under the conformance kit', () => {
  it('passes every fixture of the kit, and there are some', () => {
    const results = conformanceResults({ mount });

    expect(results.length).toBe(conformanceFixtures().length);
    expect(results.length).toBeGreaterThan(50);
    expect(results.filter(({ problems }) => problems.length > 0)).toEqual([]);
  });

  it('draws a view whose component threw as a failed view in its frame, naming nothing it held', () => {
    const [fixture] = conformanceFixtures().filter(
      ({ name }) => name === 'attribution/transcript-names-each-owner',
    );
    const throwing = {
      ...terminalCatalogue,
      text: () => {
        throw new Error('secret detail');
      },
    };
    const text = fixture && mountInkWith({ catalogue: throwing, columns: columnsOf })(fixture);
    const drawn = text?.visibleText() ?? '';

    expect(drawn).toContain('⬡');
    expect(drawn).toContain('this view failed to draw');
    expect(drawn).not.toContain('secret detail');
  });
});
