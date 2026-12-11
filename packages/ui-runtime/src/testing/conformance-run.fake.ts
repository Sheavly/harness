import { describe, expect, it } from 'vitest';
import type { Fixture, ConformanceResult, Mounted } from '../conformance/conformance.types.js';
import { conformanceFixtures } from './conformance-fixtures.fake.js';

/** What the UI shows is compared with whitespace collapsed, on both sides: layout is the UI's. */
function collapsed(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** A string as a message names it: quoted, so a control character is visible and cannot act. */
function named(text: string): string {
  return JSON.stringify(text);
}

function problemsOf(params: { fixture: Fixture; visible: string }): string[] {
  const { fixture, visible } = params;
  const { text, absent = [], order = [] } = fixture.expect;
  const missing = [...new Set([...text, ...order])]
    .filter((wanted) => !visible.includes(collapsed(wanted)))
    .map((wanted) => `missing: ${named(wanted)}`);
  const unwanted = absent
    .filter((hidden) => visible.includes(collapsed(hidden)))
    .map((hidden) => `must not be visible: ${named(hidden)}`);
  // Only strings that are all visible can be out of order: a missing one is already said.
  const misordered = !missing.length && !inOrder({ visible, order });

  return [
    ...missing,
    ...unwanted,
    ...(misordered ? [`out of order: ${order.map(named).join(', ')}`] : []),
  ];
}

/** Each string is found after the one before it, so a repeated string cannot be judged by its first sighting. */
function inOrder(params: { visible: string; order: readonly string[] }): boolean {
  let from = 0;

  for (const wanted of params.order) {
    const at = params.visible.indexOf(collapsed(wanted), from);

    if (at < 0) return false;

    from = at + collapsed(wanted).length;
  }

  return true;
}

/** What a mounted fixture shows now, against what the fixture expects; the problems name only the fixture's strings. */
export function resultOfMounted(params: { fixture: Fixture; mounted: Mounted }): ConformanceResult {
  const { fixture, mounted } = params;
  const visible = collapsed(mounted.visibleText());

  return { name: fixture.name, problems: problemsOf({ fixture, visible }) };
}

/**
 * Mounts a fixture in the UI, checks what it shows against what the fixture expects, and
 * unmounts it. The problems name the fixture's own strings, never what the UI drew. A `mount`
 * that throws is not caught: that is the UI's failure to say.
 */
export function checkFixture(params: {
  fixture: Fixture;
  mount: (fixture: Fixture) => Mounted;
}): ConformanceResult {
  const { fixture, mount } = params;
  const mounted = mount(fixture);

  try {
    return resultOfMounted({ fixture, mounted });
  } finally {
    mounted.unmount();
  }
}

/** How every fixture went in a UI: the data `runConformance` asserts on, for a test that wants to look. */
export function conformanceResults(params: {
  mount: (fixture: Fixture) => Mounted;
  fixtures?: Fixture[];
}): ConformanceResult[] {
  const { mount, fixtures = conformanceFixtures() } = params;

  return fixtures.map((fixture) => checkFixture({ fixture, mount }));
}

/**
 * Registers the conformance suite for a UI, from the UI's own test file: one test for each
 * fixture, named by it, that mounts it with the UI's adapter and fails with the problems. Every
 * UI runs the same fixtures with no overrides, so "works in any UI" is the same test everywhere.
 * `fixtures` is for a runner that read them from the JSON file; it is the in-code set by default.
 */
export function runConformance(params: {
  name: string;
  mount: (fixture: Fixture) => Mounted;
  fixtures?: Fixture[];
}): void {
  const { name, mount, fixtures = conformanceFixtures() } = params;

  describe(`conformance: ${name}`, () => {
    for (const fixture of fixtures) {
      it(fixture.name, () => {
        expect(checkFixture({ fixture, mount }).problems).toEqual([]);
      });
    }
  });
}
