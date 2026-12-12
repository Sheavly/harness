import { describe, expect, it } from 'vitest';
import type { PortCall } from '../action/action.types.js';
import { INTERACTION_KINDS } from '../conformance/conformance.constants.js';
import type {
  ConformanceResult,
  Fixture,
  InteractionStep,
  Mounted,
  StepOutcome,
} from '../conformance/conformance.types.js';
import { resultOfMounted } from './conformance-run.fake.js';
import { interactionFixtures } from './conformance-interaction.fake.js';

/** A value as a string whose key order is fixed, so two values that say the same compare equal. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, inner: unknown) =>
    typeof inner === 'object' && inner !== null && !Array.isArray(inner)
      ? Object.fromEntries(Object.entries(inner).sort(([a], [b]) => a.localeCompare(b)))
      : inner,
  );
}

/** What a step did against what the fixture says it must: the problems name only the fixture's own words. */
function stepProblems(params: {
  index: number;
  step: InteractionStep;
  outcome: StepOutcome;
  reached: PortCall[];
}): string[] {
  const { index, step, outcome, reached } = params;
  const { expect: wanted } = step;
  const label = `step ${String(index + 1)} (${step.do.do} ${step.do.component})`;
  const problems: string[] = [];

  if (canonical(reached) !== canonical(wanted.sent ? [wanted.sent] : [])) {
    problems.push(`${label}: what reached the port is not what the fixture says`);
  }

  if (outcome.refused !== wanted.blocked) {
    problems.push(`${label}: expected ${wanted.blocked ?? 'the action to be sent'}`);
  }

  if (canonical(outcome.fieldErrors) !== canonical(wanted.fieldErrors ?? {})) {
    problems.push(`${label}: the fields do not show the fixed messages the fixture says`);
  }

  if (outcome.error !== wanted.error) {
    problems.push(`${label}: the component does not show the fixed message the fixture says`);
  }

  return problems;
}

async function runSteps(params: {
  mounted: Mounted;
  steps: readonly InteractionStep[];
}): Promise<string[]> {
  const { mounted, steps } = params;
  const { interact, sent } = mounted;

  if (!interact || !sent) return ['the adapter takes no interactions'];

  const problems: string[] = [];

  for (const [index, step] of steps.entries()) {
    const before = sent().length;
    const outcome = await interact({
      step: step.do,
      ...(step.answer !== undefined && { answer: step.answer }),
    });

    problems.push(...stepProblems({ index, step, outcome, reached: sent().slice(before) }));
  }

  return problems;
}

/**
 * Mounts an `interaction` fixture, performs its steps one after the other and checks each against
 * what the fixture says (the call that reached the port, why nothing did, what the component shows),
 * then checks what the UI shows against the fixture's text, and unmounts it. A fixture of another
 * input is not one. A `mount` that throws is not caught: that is the UI's failure to say.
 */
async function checkInteractionFixture(params: {
  fixture: Fixture;
  mount: (fixture: Fixture) => Mounted;
}): Promise<ConformanceResult> {
  const { fixture, mount } = params;

  if (fixture.input.kind !== 'interaction') {
    return { name: fixture.name, problems: ['is not an interaction fixture'] };
  }

  const mounted = mount(fixture);

  try {
    const problems = await runSteps({ mounted, steps: fixture.input.steps });

    return {
      name: fixture.name,
      problems: [...problems, ...resultOfMounted({ fixture, mounted }).problems],
    };
  } finally {
    mounted.unmount();
  }
}

/** How every interaction fixture went in a UI, for a test that wants to look. One after the other. */
export async function interactionConformanceResults(params: {
  mount: (fixture: Fixture) => Mounted;
  fixtures?: Fixture[];
}): Promise<ConformanceResult[]> {
  const { mount, fixtures = interactionFixtures() } = params;
  const results: ConformanceResult[] = [];

  for (const fixture of fixtures) results.push(await checkInteractionFixture({ fixture, mount }));

  return results;
}

/**
 * Registers the interaction conformance suite for a UI that takes gestures, from the UI's own test
 * file: one test for each interaction fixture, which performs its steps through the UI's `interact`
 * and compares what reached its action port, exactly, with what the fixture says. A UI with no
 * input does not run it.
 */
export function runInteractionConformance(params: {
  name: string;
  mount: (fixture: Fixture) => Mounted;
  fixtures?: Fixture[];
}): void {
  const { name, mount, fixtures = interactionFixtures() } = params;

  describe(`interaction conformance: ${name}`, () => {
    for (const fixture of fixtures) {
      it(fixture.name, async () => {
        expect((await checkInteractionFixture({ fixture, mount })).problems).toEqual([]);
      });
    }
  });
}

/**
 * The gestures no fixture step performs: one line for each of `INTERACTION_KINDS` that appears in
 * no step, so a gesture added to the list without a fixture is named. It checks that a gesture is
 * used, not that the fixture says the right thing about it.
 */
export function interactionKindProblems(params: { fixtures: readonly Fixture[] }): string[] {
  const used = new Set(
    params.fixtures.flatMap(({ input }) =>
      input.kind === 'interaction' ? input.steps.map(({ do: gesture }) => gesture.do) : [],
    ),
  );

  return INTERACTION_KINDS.filter((kind) => !used.has(kind)).map(
    (kind) => `${kind} is an interaction that no fixture step performs`,
  );
}
