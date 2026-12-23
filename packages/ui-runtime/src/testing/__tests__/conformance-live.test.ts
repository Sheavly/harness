import { describe, expect, it } from 'vitest';
import type { Fixture, Mounted } from '../../conformance/conformance.types.js';
import { coverageProblems } from '../../conformance/conformance-coverage.utils.js';
import { boundLogsOf } from '../../live/bound-logs.utils.js';
import { TEXT_SURFACE_ORDER } from '../../text/text.constants.js';
import { textCatalogue } from '../../text/text-catalogue.utils.js';
import { renderTextUi } from '../../text/text-ui.utils.js';
import { fixtureRuntime } from '../conformance-adapter.fake.js';
import { followBoundLogs } from '../conformance-live-port.fake.js';
import { liveConformanceResults, runLiveConformance } from '../conformance-live-run.fake.js';
import { liveFixtures } from '../conformance-live.fake.js';
import { mountText } from '../conformance-text.fake.js';

// The text UI follows the sources its views bind to and passes every live fixture.
runLiveConformance({ name: 'the text UI', mount: mountText });

const failing = async (mount: (fixture: Fixture) => Mounted) =>
  (await liveConformanceResults({ mount }))
    .filter(({ problems }) => problems.length > 0)
    .map(({ name }) => name);

function runtimeOf(fixture: Fixture) {
  return fixtureRuntime({ fixture, catalogue: textCatalogue() });
}

/** An adapter that draws each bound log's title and the lines the runtime holds, as they are. */
function rawLines(fixture: Fixture): Mounted {
  const runtime = runtimeOf(fixture);
  const following = followBoundLogs(runtime);

  return {
    visibleText: () => {
      const rows: string[] = [];

      for (const view of TEXT_SURFACE_ORDER.flatMap((surface) => runtime.views(surface))) {
        for (const log of boundLogsOf(view.root)) {
          const { lines } = runtime.live().snapshot({
            source: log.source,
            owner: view.owner,
            ...(log.tail && { tail: log.tail }),
          });

          rows.push(typeof log.title === 'string' ? log.title : '', ...lines);
        }
      }

      return rows.join('\n');
    },
    settled: () => following.settled(),
    unmount: () => {
      following.stop();
      runtime.close();
    },
  };
}

/** An adapter that draws the views and follows nothing. */
function followsNothing(fixture: Fixture): Mounted {
  const runtime = runtimeOf(fixture);

  return { visibleText: () => renderTextUi(runtime), unmount: () => runtime.close() };
}

describe('the live fixtures', () => {
  it('name unique fixtures and only entries and rules in covers', () => {
    const fixtures = liveFixtures();

    expect(new Set(fixtures.map(({ name }) => name)).size).toBe(fixtures.length);
    expect(coverageProblems({ entries: ['log'], fixtures })).toEqual([]);
  });

  it('give every fixture a feed of views and the sources they bind', () => {
    for (const fixture of liveFixtures()) {
      expect(fixture.input.kind).toBe('live');
    }
  });

  it('are returned fresh each time, so a test cannot change what another reads', () => {
    expect(liveFixtures()).not.toBe(liveFixtures());
    expect(liveFixtures()).toEqual(liveFixtures());
  });
});

describe('the live suite can fail', () => {
  it('fails every fixture of a node for an adapter that follows no source', async () => {
    // The frames fixture is the exception: a UI that draws no media shows what a media component
    // degrades to whether it follows the stream or not, so there is nothing for it to miss.
    expect(await failing(followsNothing)).toEqual(
      liveFixtures()
        .map(({ name }) => name)
        .filter((name) => name !== 'source/frames'),
    );
  });

  it('fails the escape-sequence fixture for an adapter that draws the raw lines, and the frames one it draws nothing of', async () => {
    expect(await failing(rawLines)).toEqual([
      'source/node-output-escape-sequences',
      'source/frames',
    ]);
  });
});
