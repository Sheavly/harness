import { describe, expect, it } from 'vitest';
import type { ConformanceResult, Fixture, Mounted } from '../conformance/conformance.types.js';
import { liveFixtures } from './conformance-live.fake.js';
import { resultOfMounted } from './conformance-run.fake.js';

/**
 * Mounts a `live` fixture, waits until the UI says it has read the fixture's sources (`settled`, or
 * at once for a UI with nothing to wait for), checks what it shows against what the fixture
 * expects, and unmounts it. A `mount` that throws is not caught: that is the UI's failure to say.
 */
async function checkLiveFixture(params: {
  fixture: Fixture;
  mount: (fixture: Fixture) => Mounted;
}): Promise<ConformanceResult> {
  const { fixture, mount } = params;
  const mounted = mount(fixture);

  try {
    await mounted.settled?.();

    return resultOfMounted({ fixture, mounted });
  } finally {
    mounted.unmount();
  }
}

/**
 * How every live fixture went in a UI, for a test that wants to look. One after the other: a UI
 * that settles inside React's `act` cannot have two of them open at once.
 */
export async function liveConformanceResults(params: {
  mount: (fixture: Fixture) => Mounted;
  fixtures?: Fixture[];
}): Promise<ConformanceResult[]> {
  const { mount, fixtures = liveFixtures() } = params;
  const results: ConformanceResult[] = [];

  for (const fixture of fixtures) results.push(await checkLiveFixture({ fixture, mount }));

  return results;
}

/**
 * The results of the live fixtures that a UI must follow a source to pass: all but the frames one.
 * A UI that draws no media shows what a media component degrades to whether it follows the stream
 * or not, so a test that shows a UI which follows nothing failing every fixture looks here.
 */
export function followedResults(results: ConformanceResult[]): ConformanceResult[] {
  return results.filter(({ name }) => name !== 'source/frames');
}

/**
 * Registers the live-source conformance suite for a UI that follows the sources its views bind
 * to, from the UI's own test file: one test for each live fixture. A UI that follows none does
 * not run it.
 */
export function runLiveConformance(params: {
  name: string;
  mount: (fixture: Fixture) => Mounted;
  fixtures?: Fixture[];
}): void {
  const { name, mount, fixtures = liveFixtures() } = params;

  describe(`live conformance: ${name}`, () => {
    for (const fixture of fixtures) {
      it(fixture.name, async () => {
        expect((await checkLiveFixture({ fixture, mount })).problems).toEqual([]);
      });
    }
  });
}
