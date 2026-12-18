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

/** Lets what was scheduled run: a microtask, a timer and the renders they cause. */
export async function letPageSettle(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  });
}

/**
 * Lets the page settle, then looks: the whole document, head and body and anything a script put
 * in a shadow root, and what the watch saw added or changed since the last look.
 */
async function look(watch: PageWatch): Promise<string[]> {
  await letPageSettle();

  return [...unsafeMarkupIn(document.documentElement), ...watch.collect()];
}

/**
 * Mounts `fixture` and has `looker` look at it when drawn and after each step of an interaction
 * fixture, then takes it down. What every look found is given back, in order.
 */
export async function lookAtFixture(params: {
  fixture: Fixture;
  mount: (fixture: Fixture) => Mounted;
  looker: () => Promise<string[]>;
}): Promise<string[]> {
  const { fixture, mount, looker } = params;
  const mounted = mount(fixture);
  const steps = fixture.input.kind === 'interaction' ? fixture.input.steps : [];
  const found: string[] = [];

  try {
    await mounted.settled?.();
    found.push(...(await looker()));

    for (const { do: step, answer } of steps) {
      await mounted.interact?.({ step, ...(answer && { answer }) });
      found.push(...(await looker()));
    }
  } finally {
    mounted.unmount();
  }

  return found;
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
    const found = await lookAtFixture({ ...params, looker: () => look(watch) });
    const left = removeLeftBehind(baseline);

    return {
      name: params.fixture.name,
      problems: [...new Set([...found, ...watch.collect(), ...left])],
    };
  } finally {
    watch.stop();
    removeLeftBehind(baseline);
  }
}

/**
 * Checks every fixture of `fixtures` (all of the three suites and the hostile views when absent),
 * one after the other, each as `check` says, and gathers what each came to.
 *
 * @throws Error when there is no fixture, which would be a check of nothing.
 */
export async function checkEachFixture(params: {
  fixtures?: Fixture[];
  check: (fixture: Fixture) => Promise<ConformanceResult>;
}): Promise<ConformanceResult[]> {
  const { fixtures = sweptFixtures(), check } = params;
  const results: ConformanceResult[] = [];

  if (fixtures.length === 0) throw new Error('there is no fixture to sweep');

  for (const fixture of fixtures) results.push(await check(fixture));

  return results;
}

/**
 * Mounts every fixture of `fixtures` (all of the three suites and the hostile views when absent),
 * one after the other, and says what unsafe markup each one's DOM held. A web catalogue is safe
 * when no fixture has a problem.
 *
 * @throws Error when there is no fixture, which would be a sweep that checks nothing.
 */
export function sweepFixtures(params: {
  mount: (fixture: Fixture) => Mounted;
  fixtures?: Fixture[];
}): Promise<ConformanceResult[]> {
  const { mount, fixtures } = params;

  return checkEachFixture({
    ...(fixtures && { fixtures }),
    check: (fixture) => sweepOne({ fixture, mount }),
  });
}
