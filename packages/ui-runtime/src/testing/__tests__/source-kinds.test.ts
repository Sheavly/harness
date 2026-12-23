// The closing guard of live sources: every kind of source the wire can bind a view to has a handler
// in the runtime and a live conformance fixture. The kinds are read from `sourceRefSchema`'s union,
// so a kind added there fails here until both exist. It checks PRESENCE only: that a handler opens
// something and a fixture names the kind, not that the handler is right or the fixture proves it
// (the live suites run by each UI, and review, do that).
import { describe, expect, it } from 'vitest';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import type { Fixture } from '../../conformance/conformance.types.js';
import { openFrames } from '../../frames/frame-handlers.helper.js';
import type { FramesSource } from '../../frames/frames.types.js';
import { openSource } from '../../live/live-handlers.helper.js';
import type { LiveSource } from '../../live/live.types.js';
import { liveFixtures } from '../conformance-live.fake.js';
import { fakeSourcePort } from '../source-port.fake.js';
import { sourceKindProblems, sourceKinds } from '../source-kinds.fake.js';

/** Whether the runtime opens a source of `kind` for a view of an extension that owns what it asks for. */
function runtimeHasHandler(kind: string): boolean {
  // A kind the schema does not have is the point of one test: the sample is not typed to refuse it.
  const sample: Record<string, unknown> = {
    kind,
    node: nodeIdSchema.parse('n1'),
    stream: 'notes.page',
  };
  const params = {
    owner: { by: 'extension', extension: 'notes' } as const,
    port: fakeSourcePort().port,
    signal: new AbortController().signal,
  };

  // Frames are not lines, so they have a handler of their own (and a service); every other kind
  // is read into the ring of a log.
  if (kind === 'frames') {
    return openFrames({ ...params, source: sample as FramesSource }) !== undefined;
  }

  return openSource({ ...params, source: sample as LiveSource }) !== undefined;
}

const problems = (params: { kinds?: string[]; fixtures?: Fixture[] } = {}) =>
  sourceKindProblems({
    kinds: params.kinds ?? sourceKinds(),
    hasHandler: runtimeHasHandler,
    fixtures: params.fixtures ?? liveFixtures(),
  });

describe('every source kind has a runtime handler and a conformance fixture', () => {
  it('reads the kinds from the wire schema', () => {
    expect(sourceKinds()).toEqual(['node-output', 'node-entries', 'frames']);
  });

  it('holds for every kind of the schema', () => {
    expect(problems()).toEqual([]);
  });

  it('fails for a kind added to the schema that has neither (a mutation: a fake kind)', () => {
    expect(problems({ kinds: [...sourceKinds(), 'screencast'] })).toEqual([
      'screencast is a source kind the runtime has no handler for',
      'screencast is a source kind that no live conformance fixture covers',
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

  it('fails for the frames kind with no handler, and with no fixture of its own', () => {
    const noFramesHandler = (kind: string) => kind !== 'frames' && runtimeHasHandler(kind);
    const withoutFrames = liveFixtures().filter(({ covers }) => !covers.includes('source/frames'));

    expect(
      sourceKindProblems({
        kinds: sourceKinds(),
        hasHandler: noFramesHandler,
        fixtures: liveFixtures(),
      }),
    ).toEqual(['frames is a source kind the runtime has no handler for']);
    expect(problems({ fixtures: withoutFrames })).toEqual([
      'frames is a source kind that no live conformance fixture covers',
    ]);
  });

  it('does not open frames for a view that does not own the stream, or the harness', () => {
    const port = fakeSourcePort().port;
    const signal = new AbortController().signal;
    const source = { kind: 'frames', stream: 'notes.page' } as const;

    expect(
      openFrames({ source, owner: { by: 'extension', extension: 'other' }, port, signal }),
    ).toBe(undefined);
    expect(openFrames({ source, owner: { by: 'harness' }, port, signal })).toBe(undefined);
    expect(
      openFrames({
        source: { kind: 'frames', stream: 'notes.' },
        owner: { by: 'extension', extension: 'notes' },
        port,
        signal,
      }),
    ).toBe(undefined);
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
