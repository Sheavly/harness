// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { CORE_COMPONENT_TYPES } from '@sheavly/protocol/view/component.constants';
import { MissingViewFrameError } from '@sheavly/ui-react/provider/provider.errors';
import type { ViewFrameRender } from '@sheavly/ui-react/provider/provider.types';
import { defineCatalogue } from '@sheavly/ui-runtime/catalogue/catalogue.utils';
import type {
  Fixture,
  InteractionStep,
  Mounted,
} from '@sheavly/ui-runtime/conformance/conformance.types';
import { conformanceFixtures } from '@sheavly/ui-runtime/testing/conformance-fixtures.fake';
import { interactionFixtures } from '@sheavly/ui-runtime/testing/conformance-interaction.fake';
import {
  interactionConformanceResults,
  runInteractionConformance,
} from '@sheavly/ui-runtime/testing/conformance-interaction-run.fake';
import { liveFixtures as liveConformanceFixtures } from '@sheavly/ui-runtime/testing/conformance-live.fake';
import {
  followedResults,
  liveConformanceResults,
  runLiveConformance,
} from '@sheavly/ui-runtime/testing/conformance-live-run.fake';
import {
  conformanceResults,
  runConformance,
} from '@sheavly/ui-runtime/testing/conformance-run.fake';
import type { ProbeFlaws, ProbeGesture } from '../dom-mount.types.js';
import { mountDomWith } from '../dom-mount.fake.js';
import { probeCatalogue } from '../probe-catalogue.fake.js';

const probe = (flaws?: ProbeFlaws) => mountDomWith({ catalogue: probeCatalogue(flaws) });
const strictProbe = mountDomWith({ catalogue: probeCatalogue(), strict: true });

// The three suites, with no overrides: a probe of fakes that draws plain DOM passes every fixture.
runConformance({ name: 'web-ui jsdom mount (probe catalogue)', mount: probe() });
runLiveConformance({ name: 'web-ui jsdom mount (probe catalogue)', mount: probe() });
runInteractionConformance({ name: 'web-ui jsdom mount (probe catalogue)', mount: probe() });

// StrictMode renders and mounts everything twice: nothing is sent twice, nothing is left over.
runConformance({ name: 'web-ui jsdom mount (probe catalogue, StrictMode)', mount: strictProbe });
runLiveConformance({
  name: 'web-ui jsdom mount (probe catalogue, StrictMode)',
  mount: strictProbe,
});
runInteractionConformance({
  name: 'web-ui jsdom mount (probe catalogue, StrictMode)',
  mount: strictProbe,
});

/** The names of the fixtures of a suite that a mount fails, in the order the suite runs them. */
const named = (results: { name: string; problems: string[] }[]): string[] =>
  results.flatMap(({ name, problems }) => (problems.length > 0 ? [name] : []));

const failingInteraction = async (mount: (fixture: Fixture) => Mounted) =>
  named(await interactionConformanceResults({ mount }));

/** The interaction fixtures with a step of one of these kinds. */
function fixturesDoing(kinds: readonly string[]): string[] {
  return interactionFixtures()
    .filter(({ input }) =>
      input.kind === 'interaction'
        ? input.steps.some(({ do: gesture }) => kinds.includes(gesture.do))
        : false,
    )
    .map(({ name }) => name);
}

/** The interaction fixtures that expect an error or a field message to be drawn. */
function fixturesShowingMessages(): string[] {
  return interactionFixtures()
    .filter(({ input }) =>
      input.kind === 'interaction'
        ? input.steps.some(
            ({ expect: step }) =>
              step.error !== undefined || Object.keys(step.fieldErrors ?? {}).length > 0,
          )
        : false,
    )
    .map(({ name }) => name);
}

describe('the jsdom mount can fail for a web catalogue', () => {
  it('has the fixtures to run', () => {
    expect(conformanceFixtures().length).toBeGreaterThan(50);
    expect(interactionFixtures().length).toBeGreaterThanOrEqual(8);
  });

  it('fails every drawing fixture for a catalogue that draws nothing', () => {
    const nothing = () => null;
    const silent = mountDomWith({
      catalogue: defineCatalogue<ReactNode>({
        ...probeCatalogue(),
        ...Object.fromEntries(CORE_COMPONENT_TYPES.map((type) => [type, nothing])),
      }),
    });

    expect(named(conformanceResults({ mount: silent }))).toHaveLength(conformanceFixtures().length);
  });

  it('fails the attribution fixtures when the frame draws no owner', () => {
    const unframed = mountDomWith({
      catalogue: probeCatalogue(),
      frame: ({ children }) => children,
    });

    expect(named(conformanceResults({ mount: unframed }))).toEqual(
      expect.arrayContaining([
        'attribution/transcript-names-each-owner',
        'attribution/panel-names-its-owner',
        'attribution/degraded-panel-names-its-owner',
      ]),
    );
  });

  it('fails every live fixture for a catalogue whose bound log never follows its source', async () => {
    const results = followedResults(
      await liveConformanceResults({
        mount: mountDomWith({
          catalogue: defineCatalogue<ReactNode>({ ...probeCatalogue(), log: () => null }),
        }),
      }),
    );

    expect(results.length).toBeGreaterThan(0);
    expect(results.every(({ problems }) => problems.length > 0)).toBe(true);
  });

  it('fails the fixtures that type into a form, and only those, for a form that drops what is typed', async () => {
    const names = await failingInteraction(probe({ dropsFill: true }));

    expect(names).toContain('interaction/fill-and-submit');
    expect(names.every((name) => fixturesDoing(['fill']).includes(name))).toBe(true);
  });

  it('fails exactly the fixtures that expect a fixed message for components that draw none', async () => {
    const names = await failingInteraction(probe({ hidesErrors: true }));

    expect(fixturesShowingMessages().length).toBeGreaterThan(0);
    expect(names).toEqual(fixturesShowingMessages());
  });

  it.each([
    ['press', ['click']],
    ['submit', ['submit']],
    ['send', ['choose']],
    ['confirm', ['confirm']],
    ['page', ['page']],
    ['sort', ['sort']],
  ] as [ProbeGesture, string[]][])(
    'fails by fixture name for a control that ignores the %s gesture, and only the fixtures that use it',
    async (gesture, kinds) => {
      const names = await failingInteraction(probe({ ignores: [gesture] }));

      expect(names.length).toBeGreaterThan(0);
      expect(names.every((name) => fixturesDoing(kinds).includes(name))).toBe(true);
    },
  );

  it('holds no subscription on the runtime once a fixture is unmounted, with or without StrictMode', async () => {
    for (const strict of [false, true]) {
      const counts = new Map<string, { during: number; after: number }>();
      const mount = (fixture: Fixture): Mounted => {
        const held = { active: () => -1 };
        const mounted = mountDomWith({
          catalogue: probeCatalogue(),
          strict,
          observe: (spied) => {
            held.active = spied.active;
          },
        })(fixture);

        return {
          ...mounted,
          unmount: () => {
            const during = held.active();

            mounted.unmount();
            counts.set(fixture.name, { during, after: held.active() });
          },
        };
      };

      expect(await failingInteraction(mount)).toEqual([]);

      // A fixture with an interactive component subscribed while it was mounted, and left none.
      const leaking = [...counts].filter(([, { during, after }]) => during <= 0 || after !== 0);

      expect(leaking).toEqual([]);
    }
  });

  it('refuses to guess a control for a click: a button with no data-press hook is an error, not a pass', async () => {
    await expect(failingInteraction(probe({ omitsPressHook: true }))).rejects.toThrow(
      'no data-press control',
    );
  });

  it('does not take a button that carries data-confirm for a confirm gate: every click fixture but the confirm one fails', async () => {
    const mount = probe({ carriesConfirmHook: true });
    // A click the fixture expects refused as `confirm_required` goes through the runtime, and one on a
    // component the view does not draw (`unknown_component`) never reaches a control.
    const reachesControl = ({ do: step, expect }: InteractionStep) =>
      step.do === 'click' &&
      expect.blocked !== 'confirm_required' &&
      expect.blocked !== 'unknown_component';
    const clicking = interactionFixtures().filter(
      ({ input }) => input.kind === 'interaction' && input.steps.some(reachesControl),
    );

    expect(clicking.length).toBeGreaterThan(0);

    for (const fixture of clicking) {
      await expect(
        interactionConformanceResults({ mount, fixtures: [fixture] }),
        fixture.name,
      ).rejects.toThrow('no data-press control');
    }
  });

  it('fails a step whose form is submitted natively, by Enter in a field, because no handler called preventDefault', async () => {
    await expect(failingInteraction(probe({ nativeSubmit: true }))).rejects.toThrow(
      'submitted natively',
    );
  });

  it('fails exactly the interaction fixtures that submit a form, when its handler lets the native submit happen', async () => {
    const mount = probe({ nativeSubmit: true });
    const failed: string[] = [];
    const submittedNatively = async (fixture: Fixture): Promise<boolean> => {
      try {
        await interactionConformanceResults({ mount, fixtures: [fixture] });

        return false;
      } catch (caughtError) {
        // Only the failure this test is about counts: any other is a real error.
        if (caughtError instanceof Error && caughtError.message.includes('submitted natively')) {
          return true;
        }

        throw caughtError;
      }
    };

    for (const fixture of interactionFixtures()) {
      if (await submittedNatively(fixture)) failed.push(fixture.name);
    }

    const submitting = interactionFixtures()
      .filter(
        ({ input }) =>
          input.kind === 'interaction' && input.steps.some(({ do: step }) => step.do === 'submit'),
      )
      .map(({ name }) => name);

    expect(failed.sort()).toEqual(submitting.sort());
    expect(failed.length).toBeGreaterThan(0);
  });

  it('submits a form with Enter in its text field and loses nothing: the handler prevents the native submit', async () => {
    const submit = interactionFixtures().filter(
      ({ name }) => name === 'interaction/fill-and-submit',
    );
    const results = await interactionConformanceResults({ mount: probe(), fixtures: submit });

    expect(results).toEqual([{ name: 'interaction/fill-and-submit', problems: [] }]);
  });

  it('still sends a click on a confirm gate through the runtime, which refuses it', async () => {
    const gate = interactionFixtures().filter(
      ({ name }) => name === 'interaction/confirm-blocks-until-confirmed',
    );
    const results = await interactionConformanceResults({ mount: probe(), fixtures: gate });

    expect(results).toEqual([{ name: 'interaction/confirm-blocks-until-confirmed', problems: [] }]);
  });
});

describe('a mount that throws leaves nothing behind', () => {
  const liveFixture = () => liveConformanceFixtures()[0];

  it('puts back Uint8Array and the runtime when the observer throws after the swap', () => {
    const fixture = liveFixture();
    const before = { bytes: globalThis.Uint8Array, children: document.body.children.length };
    const mount = mountDomWith({
      catalogue: probeCatalogue(),
      observe: () => {
        throw new Error('the observer failed');
      },
    });

    expect(() => fixture && mount(fixture)).toThrow('the observer failed');
    expect(globalThis.Uint8Array).toBe(before.bytes);
    expect(document.body.children).toHaveLength(before.children);
  });

  it('removes its container and puts back Uint8Array when React throws while it draws', () => {
    const fixture = liveFixture();
    const noFrame: unknown = null;
    const before = { bytes: globalThis.Uint8Array, children: document.body.children.length };
    // The provider throws for a frame that is not a function, outside any view's error boundary.
    const mount = mountDomWith({
      catalogue: probeCatalogue(),
      frame: noFrame as ViewFrameRender,
    });

    expect(() => fixture && mount(fixture)).toThrow(MissingViewFrameError);
    expect(globalThis.Uint8Array).toBe(before.bytes);
    expect(document.body.children).toHaveLength(before.children);
  });
});
