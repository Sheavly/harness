import { act } from '@testing-library/react';
import type {
  ConformanceResult,
  Fixture,
  Mounted,
} from '@sheavly/ui-runtime/conformance/conformance.types';
import { conformanceFixtures } from '@sheavly/ui-runtime/testing/conformance-fixtures.fake';
import { interactionFixtures } from '@sheavly/ui-runtime/testing/conformance-interaction.fake';
import { liveFixtures } from '@sheavly/ui-runtime/testing/conformance-live.fake';
import type { PageWatch } from './dom-mount.types.js';
import { hostileFixtures } from './hostile-fixture.fake.js';
import { pageBaseline, removeLeftBehind, watchPage } from './page-watch.fake.js';
import { unsafeMarkupIn } from './safe-dom.fake.js';

/** The fixtures a web catalogue is swept over, by where they come from. */
export function sweptFixtureGroups(): Record<
  'conformance' | 'interaction' | 'live' | 'hostile',
  Fixture[]
> {
  return {
    conformance: conformanceFixtures(),
    interaction: interactionFixtures(),
    live: liveFixtures(),
    hostile: hostileFixtures(),
  };
}

/** Every fixture of the three suites and every hostile view: what a web catalogue is swept over. */
export function sweptFixtures(): Fixture[] {
  return Object.values(sweptFixtureGroups()).flat();
}

/**
 * Lets what was scheduled run (a microtask, a timer and the renders they cause), then looks: the
 * whole document, head and body and anything a script put in a shadow root, and what the watch
 * saw added or changed since the last look.
 */
async function look(watch: PageWatch): Promise<string[]> {
  await act(async () => {
    await Promise.resolve();
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  });

  return [...unsafeMarkupIn(document.documentElement), ...watch.collect()];
}

/** Mounts `fixture` and looks at it when drawn and after each step of an interaction fixture, then takes it down. */
async function lookAtFixture(params: {
  fixture: Fixture;
  mount: (fixture: Fixture) => Mounted;
  watch: PageWatch;
}): Promise<string[]> {
  const { fixture, mount, watch } = params;
  const mounted = mount(fixture);
  const steps = fixture.input.kind === 'interaction' ? fixture.input.steps : [];
  const found: string[] = [];

  try {
    await mounted.settled?.();
    found.push(...(await look(watch)));

    for (const { do: step, answer } of steps) {
      await mounted.interact?.({ step, ...(answer && { answer }) });
      found.push(...(await look(watch)));
    }
  } finally {
    mounted.unmount();
  }

  return [...found, ...watch.collect()];
}

/**
 * Sweeps one fixture: what `lookAtFixture` finds, and what the fixture left in the head or the
 * body once unmounted (which is taken away, so the next fixture starts from the same page). The
 * problems are those of every look, once each.
 */
async function sweepOne(params: {
  fixture: Fixture;
  mount: (fixture: Fixture) => Mounted;
}): Promise<ConformanceResult> {
  const baseline = pageBaseline();
  const watch = watchPage();

  try {
    const found = await lookAtFixture({ ...params, watch });
    const left = removeLeftBehind(baseline);

    return { name: params.fixture.name, problems: [...new Set([...found, ...left])] };
  } finally {
    watch.stop();
    removeLeftBehind(baseline);
  }
}

/**
 * Mounts every fixture of `fixtures` (all of the three suites and the hostile views when absent),
 * one after the other, and says what unsafe markup each one's DOM held. A web catalogue is safe
 * when no fixture has a problem.
 *
 * @throws Error when there is no fixture, which would be a sweep that checks nothing.
 */
export async function sweepFixtures(params: {
  mount: (fixture: Fixture) => Mounted;
  fixtures?: Fixture[];
}): Promise<ConformanceResult[]> {
  const { mount, fixtures = sweptFixtures() } = params;
  const results: ConformanceResult[] = [];

  if (fixtures.length === 0) throw new Error('there is no fixture to sweep');

  for (const fixture of fixtures) results.push(await sweepOne({ fixture, mount }));

  return results;
}
