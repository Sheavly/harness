import { describe, expect, expectTypeOf, it } from 'vitest';
import type { Fixture, InteractionStep } from '../../conformance/conformance.types.js';
import { fakeActionPort } from '../../testing/action-port.fake.js';
import { startActionRuntime } from '../../testing/action-runtime.fake.js';
import { interactionConformanceResults } from '../../testing/conformance-interaction-run.fake.js';
import { interactionFixtures } from '../../testing/conformance-interaction.fake.js';
import { mountText } from '../../testing/conformance-text.fake.js';
import {
  handlesHarnessAction,
  harnessActionProblems,
  harnessSample,
  performedFixtures,
} from '../../testing/harness-actions.fake.js';
import { buttonOf, stackOf } from '../../testing/interaction-views.fake.js';
import type { HarnessActionName, HarnessCall, PortCall } from '../action.types.js';
import { HARNESS_ACTIONS } from '../harness-actions.constants.js';

// The closing guard of the harness action table. It checks that the table, the runtime's readers
// and the interaction fixtures agree on the names, and that a name outside the table reaches
// nothing. It does not check that a reader is right (the validator tests) or that a call maps to the
// right client call: that is the test of the app that wires the port.

/** Whether a harness view naming `name` gets an action sent, with the arguments a valid call of it takes. */
async function sentFromAHarnessView(name: string): Promise<boolean> {
  const sample = harnessSample(name) ?? { payload: undefined, values: undefined };
  const action = { name, ...(sample.payload !== undefined && { payload: sample.payload }) };
  const needsText = sample.values !== undefined;
  const component = needsText
    ? {
        type: 'form',
        id: 'go',
        fields: [{ name: 'text', label: 'Text', kind: 'text' }],
        submit: { label: 'Go', action },
      }
    : buttonOf({ id: 'go', action });
  const { runtime, port, at } = startActionRuntime({ root: stackOf(component), owner: 'harness' });

  if (needsText) runtime.local().fill({ ...at('go'), field: 'text', value: 'hello' });

  const result = await runtime.actions().dispatch(at('go'));

  return result.sent && port.sent.length === 1;
}

const withoutStepsSending = (name: string): Fixture[] =>
  interactionFixtures().map((fixture) =>
    fixture.input.kind === 'interaction'
      ? {
          ...fixture,
          input: {
            ...fixture.input,
            steps: fixture.input.steps.filter(
              ({ expect: wanted }) =>
                !(wanted.sent?.by === 'harness' && wanted.sent.call.name === name),
            ),
          },
        }
      : fixture,
  );

describe('the harness action table is closed', () => {
  it('lists four actions, each handled by the runtime and sent by an interaction fixture the runner passed', async () => {
    expect([...HARNESS_ACTIONS]).toEqual([
      'answer-approval',
      'cancel-node',
      'message-node',
      'stop',
    ]);
    expect(
      harnessActionProblems({
        names: HARNESS_ACTIONS,
        handled: handlesHarnessAction,
        fixtures: interactionFixtures(),
        performed: performedFixtures(await interactionConformanceResults({ mount: mountText })),
      }),
    ).toEqual([]);
  });

  it('holds exactly the names a harness view can send, whatever other names it is given', async () => {
    const candidates = [
      ...HARNESS_ACTIONS,
      'format-disk',
      'answer-prompt',
      'constructor',
      'tostring',
      'hasownproperty',
      'proto',
      'toString',
      '__proto__',
    ];
    const accepted: string[] = [];

    for (const name of candidates) {
      if (await sentFromAHarnessView(name)) accepted.push(name);
    }

    expect(accepted).toEqual([...HARNESS_ACTIONS]);
  });

  it('refuses a name outside the table at the type level, in a call and in the port', () => {
    // @ts-expect-error a name outside the table is not a call of the table
    const stray: HarnessCall = { name: 'format-disk' };
    const { port } = fakeActionPort();

    // @ts-expect-error the harness method takes a call of the table only
    void port.harness({ call: { name: 'format-disk' }, signal: new AbortController().signal });

    expect(stray.name).toBe('format-disk');
    expectTypeOf<HarnessCall['name']>().toEqualTypeOf<HarnessActionName>();
    expectTypeOf<(typeof HARNESS_ACTIONS)[number]>().toEqualTypeOf<HarnessActionName>();
  });

  it('never reaches the table from an extension’s view, whatever its action is named', async () => {
    for (const name of HARNESS_ACTIONS) {
      const { runtime, port, at } = startActionRuntime({
        root: stackOf(buttonOf({ id: 'go', action: { name } })),
        owner: 'notes',
      });

      await runtime.actions().dispatch(at('go'));

      expect(port.sent).toMatchObject([{ by: 'extension', extension: 'notes', action: name }]);
    }
  });
});

describe('the guard can fail', () => {
  const problems = (params: {
    names?: readonly string[];
    fixtures?: Fixture[];
    performed?: readonly string[];
  }) => {
    const fixtures = params.fixtures ?? interactionFixtures();

    return harnessActionProblems({
      names: params.names ?? HARNESS_ACTIONS,
      handled: handlesHarnessAction,
      fixtures,
      performed: params.performed ?? fixtures.map(({ name }) => name),
    });
  };
  const noneSends = (name: string) =>
    `${name} is a harness action that no interaction fixture the runner passed sends`;

  it('names an action in the table that the runtime has no reader for and no fixture sends', () => {
    expect(problems({ names: [...HARNESS_ACTIONS, 'format-disk'] })).toEqual([
      'format-disk is a harness action the runtime does not handle',
      noneSends('format-disk'),
    ]);
  });

  it('names an action in the table that no fixture sends', () => {
    expect(problems({ fixtures: withoutStepsSending('stop') })).toEqual([noneSends('stop')]);
  });

  it('names every action whose fixture the runner never performed', async () => {
    const skipped = 'owner/harness-reaches-the-closed-table';
    const results = await interactionConformanceResults({
      mount: mountText,
      fixtures: interactionFixtures().filter(({ name }) => name !== skipped),
    });

    expect(results.map(({ name }) => name)).not.toContain(skipped);
    expect(problems({ performed: performedFixtures(results) })).toEqual(
      HARNESS_ACTIONS.map(noneSends),
    );
  });

  it('names every action whose fixture the runner performed and did not pass', async () => {
    const results = await interactionConformanceResults({
      mount: (fixture) => {
        const mounted = mountText(fixture);

        return { visibleText: () => mounted.visibleText(), unmount: () => mounted.unmount() };
      },
    });

    expect(performedFixtures(results)).toEqual([]);
    expect(problems({ performed: performedFixtures(results) })).toEqual(
      HARNESS_ACTIONS.map(noneSends),
    );
  });

  it('names a fixture name used twice, so a failing copy cannot hide behind a passing one', () => {
    const [first] = interactionFixtures();

    expect(first).toBeDefined();
    expect(problems({ fixtures: [...interactionFixtures(), ...(first ? [first] : [])] })).toEqual([
      `${first?.name ?? ''} is the name of more than one interaction fixture`,
    ]);
  });

  it('names an action the table lists twice', () => {
    expect(problems({ names: [...HARNESS_ACTIONS, 'stop'] })).toEqual([
      'stop is in the harness action table twice',
    ]);
  });

  it('names an action a fixture sends that the table does not hold', () => {
    const call: { name: string } = { name: 'reboot' };
    const rogue = { by: 'harness', call } as unknown as PortCall;
    const step: InteractionStep = {
      do: { do: 'click', component: 'reboot' },
      expect: { sent: rogue },
    };
    const fixture: Fixture = {
      name: 'owner/rogue',
      covers: [],
      input: { kind: 'interaction', events: [], steps: [step] },
      expect: { text: [] },
    };

    expect(problems({ fixtures: [...interactionFixtures(), fixture] })).toEqual([
      'reboot is sent by an interaction fixture but is not in the harness action table',
    ]);
  });
});
