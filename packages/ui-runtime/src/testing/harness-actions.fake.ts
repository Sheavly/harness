import type { HarnessActionName } from '../action/action.types.js';
import { parseHarnessCall } from '../action/harness-actions.validator.js';
import type { ConformanceResult, Fixture } from '../conformance/conformance.types.js';

/** The arguments a valid call of each action of the table is made from; a name added to the table needs one here. */
const SAMPLES: Record<HarnessActionName, { payload: unknown; values: unknown }> = {
  'answer-approval': {
    payload: { approval: 'ap-1', response: { decision: 'approve' } },
    values: undefined,
  },
  'cancel-node': { payload: { node: 'agent-1' }, values: undefined },
  'message-node': { payload: { node: 'agent-1' }, values: { text: 'hello' } },
  stop: { payload: undefined, values: undefined },
};

/** The arguments of a valid call of `name`, or `undefined` for a name the table does not hold. */
export function harnessSample(name: string): { payload: unknown; values: unknown } | undefined {
  return Object.hasOwn(SAMPLES, name) ? SAMPLES[name as HarnessActionName] : undefined;
}

/** Whether the runtime turns the sample of `name` into a call of that name: it has a reader for it. */
export function handlesHarnessAction(name: string): boolean {
  const sample = harnessSample(name);

  return sample !== undefined && parseHarnessCall({ name, ...sample })?.name === name;
}

/** The names of the harness calls the steps of the interaction fixtures expect to reach the port. */
function namesSentBy(fixtures: readonly Fixture[]): string[] {
  return fixtures.flatMap(({ input }) =>
    input.kind === 'interaction'
      ? input.steps.flatMap(({ expect: wanted }) =>
          wanted.sent?.by === 'harness' ? [wanted.sent.call.name] : [],
        )
      : [],
  );
}

/** The fixtures a runner performed and that passed, by name, from its results. */
export function performedFixtures(results: readonly ConformanceResult[]): string[] {
  return results.filter(({ problems }) => problems.length === 0).map(({ name }) => name);
}

/**
 * What is missing for the harness action table to be closed and followed: a name the table lists
 * twice, a name the runtime has no reader for (`handled`), a name no interaction fixture sends, and
 * a name a fixture sends that the table does not hold. A fixture counts for a name only when the
 * runner performed it and it passed (`performed`, from `performedFixtures` of the runner's
 * results), so a fixture that was skipped or failed covers nothing. One line for each, naming the
 * action; empty when the table, the runtime and the fixtures agree.
 *
 * It checks that the three agree on the names, not that a reader is right or a fixture exercises it
 * well: that a call maps to the right client call is the test of the app that wires the port.
 */
export function harnessActionProblems(params: {
  names: readonly string[];
  handled: (name: string) => boolean;
  fixtures: readonly Fixture[];
  performed: readonly string[];
}): string[] {
  const { names, handled, fixtures, performed } = params;
  const declared = new Set(namesSentBy(fixtures));
  const sent = new Set(namesSentBy(fixtures.filter(({ name }) => performed.includes(name))));

  const fixtureNames = fixtures.map(({ name }) => name);

  return [
    // The runner's results go by name: a failing copy must not hide behind a passing one.
    ...[...new Set(fixtureNames.filter((name, index) => fixtureNames.indexOf(name) !== index))].map(
      (name) => `${name} is the name of more than one interaction fixture`,
    ),

    ...names
      .filter((name, index) => names.indexOf(name) !== index)
      .map((name) => `${name} is in the harness action table twice`),
    ...names
      .filter((name) => !handled(name))
      .map((name) => `${name} is a harness action the runtime does not handle`),
    ...names
      .filter((name) => !sent.has(name))
      .map(
        (name) => `${name} is a harness action that no interaction fixture the runner passed sends`,
      ),
    ...[...declared]
      .filter((name) => !names.includes(name))
      .map(
        (name) =>
          `${name} is sent by an interaction fixture but is not in the harness action table`,
      ),
  ];
}
