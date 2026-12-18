import axe from 'axe-core';
import type {
  ConformanceResult,
  Fixture,
  Mounted,
} from '@sheavly/ui-runtime/conformance/conformance.types';
import { AXE_DISABLED_RULES } from './axe.constants.js';
import { checkEachFixture, letPageSettle, lookAtFixture } from './fixture-sweep.fake.js';

/**
 * What axe found wrong in `root`, one line for each rule: its id, how many nodes and the first.
 * The rules of `AXE_DISABLED_RULES` do not run unless `disabled` says which do not.
 */
export async function axeViolationsIn(params: {
  root: HTMLElement;
  disabled?: readonly string[];
}): Promise<string[]> {
  const { root, disabled = AXE_DISABLED_RULES } = params;
  const rules = Object.fromEntries(disabled.map((id) => [id, { enabled: false }]));
  const results = await axe.run(root, { rules, resultTypes: ['violations'] });

  return results.violations.map(
    ({ id, nodes }) => `${id} on ${String(nodes.length)} node(s), first ${nodes[0]?.html ?? ''}`,
  );
}

/**
 * Mounts every fixture of `fixtures` (all of the three suites and the hostile views when absent),
 * one after the other, and runs axe over the page when each is drawn and after each step of an
 * interaction fixture. The problems of a fixture are the axe rules it broke, each once.
 *
 * @throws Error when there is no fixture, which would be a gate that checks nothing.
 */
export async function axeFixtures(params: {
  mount: (fixture: Fixture) => Mounted;
  fixtures?: Fixture[];
}): Promise<ConformanceResult[]> {
  const { mount, fixtures } = params;
  const looker = async () => {
    await letPageSettle();

    return axeViolationsIn({ root: document.body });
  };

  return checkEachFixture({
    ...(fixtures && { fixtures }),
    check: async (fixture) => {
      const found = await lookAtFixture({ fixture, mount, looker });

      return { name: fixture.name, problems: [...new Set(found)] };
    },
  });
}
