// The closing guard of live sources: every kind of source the wire can bind a view to has a handler
// in the runtime and a live conformance fixture. The kinds are read from `sourceRefSchema`'s union,
// so a kind added there fails here until both exist. It checks PRESENCE only: that a handler opens
// something and a fixture names the kind, not that the handler is right or the fixture proves it
// (the live suites run by each UI, and review, do that).
import { describe, expect, it } from 'vitest';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import type { Fixture } from '../../conformance/conformance.types.js';
import { openSource } from '../../live/live-handlers.helper.js';
import type { LiveSource } from '../../live/live.types.js';
import { liveFixtures } from '../conformance-live.fake.js';
import { fakeSourcePort } from '../source-port.fake.js';
import { sourceKindProblems, sourceKinds } from '../source-kinds.fake.js';

/** Whether the runtime opens a source of `kind` for a view of an extension that owns what it asks for. */
function runtimeHasHandler(kind: string): boolean {
  // A kind the schema does not have is the point of one test: the sample is not typed to refuse it.
  const sample: Record<string, unknown> = { kind, node: nodeIdSchema.parse('n1') };
  const source = sample as LiveSource;

  return (
    openSource({
      source,
      owner: { by: 'extension', extension: 'notes' },
      port: fakeSourcePort().port,
      signal: new AbortController().signal,
    }) !== undefined
  );
}

const problems = (params: { kinds?: string[]; fixtures?: Fixture[] } = {}) =>
  sourceKindProblems({
    kinds: params.kinds ?? sourceKinds(),
    hasHandler: runtimeHasHandler,
    fixtures: params.fixtures ?? liveFixtures(),
  });

describe('every source kind has a runtime handler and a conformance fixture', () => {
  it('reads the kinds from the wire schema', () => {
    expect(sourceKinds()).toEqual(['node-output', 'node-entries']);
  });

  it('holds for every kind of the schema', () => {
    expect(problems()).toEqual([]);
  });

  it('fails for a kind added to the schema that has neither (a mutation: a fake kind)', () => {
    expect(problems({ kinds: [...sourceKinds(), 'frames'] })).toEqual([
      'frames is a source kind the runtime has no handler for',
      'frames is a source kind that no live conformance fixture covers',
    ]);
  });

  it('fails for a kind whose handler is missing (a mutation: a runtime without one)', () => {
    const noEntriesHandler = (kind: string) => kind !== 'node-entries' && runtimeHasHandler(kind);

    expect(
      sourceKindProblems({
        kinds: sourceKinds(),
        hasHandler: noEntriesHandler,
        fixtures: liveFixtures(),
      }),
    ).toEqual(['node-entries is a source kind the runtime has no handler for']);
  });

  it('fails for a kind whose fixture is missing (a mutation: no fixture of that kind)', () => {
    const withoutEntries = liveFixtures().filter(
      ({ covers }) => !covers.includes('source/node-entries'),
    );

    expect(problems({ fixtures: withoutEntries })).toEqual([
      'node-entries is a source kind that no live conformance fixture covers',
    ]);
  });

  it('does not count a fixture that only names the kind in covers', () => {
    const namesOnly = liveFixtures().map((fixture) =>
      fixture.covers.includes('source/node-entries')
        ? { ...fixture, input: { kind: 'tree' as const, root: {} } }
        : fixture,
    );

    expect(problems({ fixtures: namesOnly })).toEqual([
      'node-entries is a source kind that no live conformance fixture covers',
    ]);
  });
});
