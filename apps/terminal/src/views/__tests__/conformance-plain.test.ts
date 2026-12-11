import { describe, expect, it } from 'vitest';
import type { Fixture, Mounted } from '@sheavly/ui-runtime/conformance/conformance.types';
import {
  fixtureRuntime,
  renderFixture,
} from '@sheavly/ui-runtime/testing/conformance-adapter.fake';
import { conformanceFixtures } from '@sheavly/ui-runtime/testing/conformance-fixtures.fake';
import {
  conformanceResults,
  runConformance,
} from '@sheavly/ui-runtime/testing/conformance-run.fake';
import { followBoundLogs } from '@sheavly/ui-runtime/testing/conformance-live-port.fake';
import { liveFixtures } from '@sheavly/ui-runtime/testing/conformance-live.fake';
import {
  liveConformanceResults,
  runLiveConformance,
} from '@sheavly/ui-runtime/testing/conformance-live-run.fake';
import type { LiveParams } from '@sheavly/ui-runtime/live/live.types';
import { textCatalogue } from '@sheavly/ui-runtime/text/text-catalogue.utils';
import { TEXT_SURFACE_ORDER } from '@sheavly/ui-runtime/text/text.constants';
import { strayControls } from '../../markdown/testing/terminal-escapes.fake.js';
import { plainTerminalText } from '../../render/terminal-text.utils.js';
import { COMMIT_LOG_ROWS } from '../view-placer.constants.js';
import { drawViewsAsText } from '../text-draw-views.helper.js';
import { textOfViews } from '../text-views.helper.js';

/**
 * The `classic` and `plain` modes: the runtime's text UI through `textOfViews`. A `tree` fixture
 * has no views to place, so its resolved tree is drawn with the same text catalogue. The runtime
 * is the kit's: the surfaces and width class each fixture says the UI has, and every surface
 * drawn, which is what the text UI is.
 */
function mountPlain(fixture: Fixture): Mounted {
  const catalogue = textCatalogue();
  const runtime = fixtureRuntime({ fixture, catalogue });
  const text =
    fixture.input.kind === 'tree'
      ? plainTerminalText(renderFixture({ fixture, catalogue, runtime }).join('\n'))
      : textOfViews(runtime);

  return { visibleText: () => text, unmount: () => runtime.close() };
}

runConformance({ name: 'terminal-plain', mount: mountPlain });

/**
 * The live fixtures through the way the plain chat draws a block: the lines the mount follows,
 * handed to `drawViewsAsText` as the footer hands them, every surface drawn.
 */
function mountPlainLive(fixture: Fixture): Mounted {
  const runtime = fixtureRuntime({ fixture, catalogue: textCatalogue() });
  // The footer follows in a runtime of its own, not the one it draws with: the lines must come
  // through what `drawViewsAsText` is given, not through the draw runtime's own sources.
  const follower = fixtureRuntime({ fixture, catalogue: textCatalogue() });
  const following = followBoundLogs(follower);
  const live = {
    rows: COMMIT_LOG_ROWS,
    reader: (params: LiveParams) => follower.live().snapshot(params),
  };

  return {
    visibleText: () =>
      drawViewsAsText({
        runtime,
        views: TEXT_SURFACE_ORDER.flatMap((surface) => runtime.views(surface)),
        live,
      }).join('\n'),
    settled: () => following.settled(),
    unmount: () => {
      following.stop();
      follower.close();
      runtime.close();
    },
  };
}

runLiveConformance({ name: 'terminal-plain', mount: mountPlainLive });

describe('the plain modes with a bound log', () => {
  it('pass every live fixture, and there are some', async () => {
    const results = await liveConformanceResults({ mount: mountPlainLive });

    expect(results.length).toBe(liveFixtures().length);
    expect(results.filter(({ problems }) => problems.length > 0)).toEqual([]);
  });

  it('write no escape, bell or styling for what a node wrote', async () => {
    for (const fixture of liveFixtures()) {
      const mounted = mountPlainLive(fixture);

      await mounted.settled?.();

      const rows = mounted.visibleText().split('\n');

      mounted.unmount();
      expect(rows.flatMap(strayControls), fixture.name).toEqual([]);
    }
  });
});

describe('the plain modes', () => {
  it('pass every fixture of the kit', () => {
    expect(
      conformanceResults({ mount: mountPlain }).filter(({ problems }) => problems.length > 0),
    ).toEqual([]);
  });

  it('write no escape, bell or styling in any fixture', () => {
    const fixtures = conformanceFixtures();

    expect(fixtures.length).toBeGreaterThan(50);

    for (const fixture of fixtures) {
      const text = mountPlain(fixture).visibleText();

      expect(strayControls(text), fixture.name).toEqual([]);
    }
  });
});
