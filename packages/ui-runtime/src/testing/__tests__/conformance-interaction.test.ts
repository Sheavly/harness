import { describe, expect, it } from 'vitest';
import type { PortCall } from '../../action/action.types.js';
import { INTERACTION_KINDS } from '../../conformance/conformance.constants.js';
import type { Fixture, Interaction, Mounted } from '../../conformance/conformance.types.js';
import { coverageProblems } from '../../conformance/conformance-coverage.utils.js';
import { conformanceFixtures } from '../conformance-fixtures.fake.js';
import {
  interactionConformanceResults,
  interactionKindProblems,
  runInteractionConformance,
} from '../conformance-interaction-run.fake.js';
import { interactionFixtures } from '../conformance-interaction.fake.js';
import { mountText } from '../conformance-text.fake.js';

// The text UI performs every gesture through the runtime and passes every interaction fixture.
runInteractionConformance({ name: 'the text UI', mount: mountText });

const failing = async (mount: (fixture: Fixture) => Mounted) =>
  (await interactionConformanceResults({ mount }))
    .filter(({ problems }) => problems.length > 0)
    .map(({ name }) => name);

/** The text UI's adapter with what it reports of the port changed, as a broken UI would. */
function tampered(params: {
  sent?: (calls: PortCall[]) => PortCall[];
  hideRefusals?: boolean;
}): (fixture: Fixture) => Mounted {
  return (fixture) => {
    const mounted = mountText(fixture);
    const { interact, sent } = mounted;

    return {
      ...mounted,
      ...(interact && {
        interact: async (call) => {
          const outcome = await interact(call);

          if (!params.hideRefusals) return outcome;

          const { refused, ...shown } = outcome;

          return refused === undefined ? outcome : shown;
        },
      }),
      ...(sent && { sent: () => (params.sent ? params.sent(sent()) : sent()) }),
    };
  };
}

const withoutValues = (calls: PortCall[]): PortCall[] =>
  calls.map((call) => {
    if (call.by !== 'extension') return call;

    const { values, ...body } = call.body;

    return values === undefined ? call : { ...call, body };
  });

const extensionFromPayload = (calls: PortCall[]): PortCall[] =>
  calls.map((call) => {
    const forged: unknown =
      call.by === 'extension' && typeof call.body.payload === 'object' && call.body.payload
        ? (call.body.payload as { extension?: unknown }).extension
        : undefined;

    return call.by === 'extension' && typeof forged === 'string'
      ? { ...call, extension: forged }
      : call;
  });

describe('the interaction fixtures', () => {
  it('name unique fixtures and use only rules in covers', () => {
    const fixtures = interactionFixtures();

    expect(new Set(fixtures.map(({ name }) => name)).size).toBe(fixtures.length);
    expect(
      coverageProblems({
        entries: ['button', 'form', 'choice', 'confirm', 'table'],
        fixtures,
      }),
    ).toEqual([]);
    expect(fixtures.every(({ input }) => input.kind === 'interaction')).toBe(true);
  });

  it('are not in the fixtures every UI runs, which a UI with no input still passes', () => {
    const names = new Set(conformanceFixtures().map(({ name }) => name));

    expect(interactionFixtures().filter(({ name }) => names.has(name))).toEqual([]);
  });

  it('are returned fresh each time, so a test cannot change what another reads', () => {
    expect(interactionFixtures()).not.toBe(interactionFixtures());
    expect(interactionFixtures()).toEqual(interactionFixtures());
  });

  it('use every gesture there is, and the check names one that no step uses', () => {
    expect(interactionKindProblems({ fixtures: interactionFixtures() })).toEqual([]);

    const withoutSort = interactionFixtures().map((fixture) =>
      fixture.input.kind === 'interaction'
        ? {
            ...fixture,
            input: {
              ...fixture.input,
              steps: fixture.input.steps.filter(({ do: gesture }) => gesture.do !== 'sort'),
            },
          }
        : fixture,
    );

    expect(interactionKindProblems({ fixtures: withoutSort })).toEqual([
      'sort is an interaction that no fixture step performs',
    ]);
  });

  it('list the gestures of the Interaction type exactly: a gesture added to either fails here', () => {
    // A Record over the union's tag: a member added to `Interaction` without a line here does not compile.
    const ofTheType: Record<Interaction['do'], true> = {
      click: true,
      fill: true,
      submit: true,
      choose: true,
      confirm: true,
      page: true,
      sort: true,
    };

    expect([...INTERACTION_KINDS].sort()).toEqual(Object.keys(ofTheType).sort());
  });
});

describe('the interaction suite can fail', () => {
  it('fails every fixture for an adapter that takes no gestures', async () => {
    const mount = (fixture: Fixture): Mounted => {
      const mounted = mountText(fixture);

      return { visibleText: () => mounted.visibleText(), unmount: () => mounted.unmount() };
    };

    expect(await failing(mount)).toEqual(interactionFixtures().map(({ name }) => name));
  });

  it('fails every fixture for an adapter whose gestures do nothing, so none passes without being performed', async () => {
    const mount = (fixture: Fixture): Mounted => {
      const mounted = mountText(fixture);

      return {
        visibleText: () => mounted.visibleText(),
        unmount: () => mounted.unmount(),
        interact: () => Promise.resolve({ fieldErrors: {} }),
        sent: () => [],
      };
    };

    expect(await failing(mount)).toEqual(interactionFixtures().map(({ name }) => name));
  });

  it('fails every fixture that expects a refusal for a UI that reports none, as one that ignores the gate does', async () => {
    expect(await failing(tampered({ hideRefusals: true }))).toEqual(
      interactionFixtures()
        .filter(({ input }) =>
          input.kind === 'interaction'
            ? input.steps.some(({ expect: wanted }) => wanted.blocked !== undefined)
            : false,
        )
        .map(({ name }) => name),
    );
  });

  it('fails only the owner fixture for a UI that takes the extension’s name from a payload', async () => {
    expect(await failing(tampered({ sent: extensionFromPayload }))).toEqual([
      'owner/extension-name-comes-from-the-owner',
    ]);
  });

  it('fails every fixture that sends values for a UI that drops them', async () => {
    const failed = await failing(tampered({ sent: withoutValues }));

    expect(failed).toEqual([
      'interaction/fill-and-submit',
      'interaction/invalid-values-are-not-sent',
      'interaction/a-400-names-the-fields',
      'interaction/choose',
      'interaction/paging-and-sort',
    ]);
  });

  it('names the step and the fixture’s own words in a problem, never a value of the UI', async () => {
    const results = await interactionConformanceResults({
      mount: tampered({ hideRefusals: true }),
      fixtures: interactionFixtures().filter(
        ({ name }) => name === 'interaction/confirm-blocks-until-confirmed',
      ),
    });

    expect(results[0]?.problems).toEqual([
      'step 1 (click delete): expected confirm_required',
      'step 2 (click ask): expected confirm_required',
      'step 4 (click delete): expected confirm_required',
    ]);
  });
});
