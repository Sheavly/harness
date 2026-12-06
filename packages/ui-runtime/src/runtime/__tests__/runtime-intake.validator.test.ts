import { describe, expect, it } from 'vitest';
import {
  entryEvent,
  openedEntry,
  patchEntry,
  putEntry,
  removedEntry,
  snapshotEvent,
  snapshotView,
} from '../../testing/view-entries.fake.js';
import { readFeedEvent } from '../runtime-intake.validator.js';

const text = { type: 'text', id: 't', content: 'hi' };

function nested(depth: number): unknown {
  let value: unknown = { type: 'text', content: 'x' };

  for (let level = 0; level < depth; level += 1) value = { type: 'stack', children: [value] };

  return value;
}

describe('readFeedEvent: what is accepted', () => {
  it.each([
    ['a put', putEntry({ root: text })],
    ['a patch', patchEntry({ rev: 2, ops: [{ op: 'remove', id: 't' }] })],
    ['a removal', removedEntry({})],
    ['an opened entry', openedEntry()],
  ])('reads %s as an entry', (_, entry) => {
    expect(readFeedEvent(entryEvent(entry))).toMatchObject({ kind: 'entry' });
  });

  it('reads a snapshot as its valid views', () => {
    expect(
      readFeedEvent(
        snapshotEvent({
          views: [snapshotView({ root: text }), snapshotView({ key: 'b', root: text })],
        }),
      ),
    ).toMatchObject({ kind: 'snapshot', leftOut: 0, views: [{ key: 'main' }, { key: 'b' }] });
  });
});

describe('readFeedEvent: what is refused, without a throw', () => {
  it.each([
    undefined,
    null,
    1,
    'x',
    [],
    {},
    { type: 'other' },
    { type: 'entry' },
    { type: 'snapshot' },
  ])('refuses %j', (event) => {
    expect(readFeedEvent(event)).toEqual({ kind: 'invalid' });
  });

  it.each([
    ['an entry holding an unknown key', { ...putEntry({ root: text }), surprise: 1 }],
    [
      'a put with a javascript: link',
      putEntry({ root: { type: 'link', to: { url: 'javascript:alert(1)' } } }),
    ],
    ['a put nested far past any stack', putEntry({ root: nested(100_000) })],
    [
      'a put past the size a view may have',
      putEntry({ root: text, extra: { filler: 'x'.repeat(300_000) } }),
    ],
    ['an entry with a BigInt', putEntry({ root: text, extra: { rev: 1n } })],
    [
      'a put with a hostile __proto__ key',
      JSON.parse('{"type":"view_put","__proto__":{"a":1}}') as unknown,
    ],
  ])('refuses %s', (_, entry) => {
    expect(readFeedEvent(entryEvent(entry))).toEqual({ kind: 'invalid' });
  });

  it('reads a put with a component of an unknown type where a container holds components', () => {
    const root = { type: 'stack', children: [{ type: 'sparkline', alt: 'a trend' }] };

    expect(readFeedEvent(entryEvent(putEntry({ root })))).toMatchObject({ kind: 'entry' });
    expect(readFeedEvent(entryEvent(putEntry({ root: { type: 'sparkline' } })))).toMatchObject({
      kind: 'entry',
    });
  });

  it('says a put with an unknown component where only a core one fits is that, not damage', () => {
    const root = {
      type: 'table',
      columns: [{ key: 'a', label: 'A' }],
      rows: [{ id: 'r1', cells: { a: { type: 'sparkline' } } }],
    };

    expect(readFeedEvent(entryEvent(putEntry({ root })))).toEqual({ kind: 'unknown_component' });
  });

  it.each([
    ['a type that is no well-formed name', { type: 'Not A Name' }],
    ['a duplicate id', { type: 'text', id: 'a', content: 'x' }],
  ])('says a put that is unknown AND malformed (%s) is damage, not unknown', (_, other) => {
    const table = {
      type: 'table',
      columns: [{ key: 'a', label: 'A' }],
      rows: [
        { id: 'r1', cells: { a: { type: 'sparkline' } } },
        { id: 'r2', cells: { a: { type: 'text', id: 'a', content: 'y' } } },
      ],
    };
    const root = { type: 'stack', children: [table, other] };
    const intake = readFeedEvent(snapshotEvent({ views: [snapshotView({ root })] }));

    expect(readFeedEvent(entryEvent(putEntry({ root })))).toEqual({ kind: 'invalid' });
    expect(intake).toMatchObject({ kind: 'snapshot', leftOut: 1, unknownComponentViews: 0 });
  });

  it('says a put whose unknown type is no well-formed type name is damage', () => {
    const root = { type: 'stack', children: [{ type: 'Not A Name' }] };

    expect(readFeedEvent(entryEvent(putEntry({ root })))).toEqual({ kind: 'invalid' });
  });

  it('reads the position of an entry and the one a snapshot covers', () => {
    expect(readFeedEvent(entryEvent(putEntry({ root: text, position: 7 })))).toMatchObject({
      kind: 'entry',
      position: 7,
    });
    const cell = {
      type: 'table',
      columns: [{ key: 'a', label: 'A' }],
      rows: [{ id: 'r1', cells: { a: { type: 'sparkline' } } }],
    };

    expect(
      readFeedEvent(snapshotEvent({ views: [snapshotView({ root: cell })], position: 4 })),
    ).toMatchObject({
      kind: 'snapshot',
      covers: 4,
      leftOut: 0,
      unknownComponentViews: 1,
      views: [],
    });
  });

  it('reads the entry of an event once, so a getter cannot answer differently twice', () => {
    let reads = 0;
    const event = {
      type: 'entry',
      get entry(): unknown {
        reads += 1;

        return reads === 1 ? putEntry({ root: text }) : putEntry({ root: nested(100_000) });
      },
    };

    expect(readFeedEvent(event)).toMatchObject({ kind: 'entry' });
    expect(reads).toBe(1);
  });

  it('refuses a cyclic entry', () => {
    const cycle: Record<string, unknown> = { ...putEntry({ root: text }) };

    cycle.self = cycle;

    expect(readFeedEvent(entryEvent(cycle))).toEqual({ kind: 'invalid' });
  });

  it('refuses a patch whose replacement is nested far past any stack', () => {
    const entry = patchEntry({
      rev: 2,
      ops: [{ op: 'replace', id: 't', with: nested(100_000) }],
    });

    expect(readFeedEvent(entryEvent(entry))).toEqual({ kind: 'invalid' });
  });

  it('refuses a patch appending a payload nested past the JSON depth a view may have', () => {
    let payload: unknown = 1;

    for (let level = 0; level < 5_000; level += 1) payload = { a: payload };

    const button = { type: 'button', id: 'b', label: 'Go', action: { name: 'go', payload } };
    const entry = patchEntry({ rev: 2, ops: [{ op: 'append', id: 'root', items: [button] }] });

    expect(readFeedEvent(entryEvent(entry))).toEqual({ kind: 'invalid' });
  });
});

describe('readFeedEvent: a snapshot with hostile views', () => {
  it('keeps the valid views and counts the others, each judged on its own', () => {
    const intake = readFeedEvent(
      snapshotEvent({
        views: [
          snapshotView({ key: 'ok', root: text }),
          snapshotView({ key: 'deep', root: nested(100_000) }),
          snapshotView({ key: 'ok', root: text }),
          snapshotView({ key: 'huge', root: text, extra: { title: 'x'.repeat(300_000) } }),
          null,
        ],
      }),
    );

    expect(intake).toMatchObject({ kind: 'snapshot', leftOut: 4 });
    expect(intake.kind === 'snapshot' ? intake.views.map(({ key }) => key) : []).toEqual(['ok']);
  });

  it('keeps at most the 256 views a conversation may have', () => {
    const views = Array.from({ length: 300 }, (_, index) =>
      snapshotView({ key: `v${String(index)}`, placedAt: index, root: text }),
    );
    const intake = readFeedEvent(snapshotEvent({ views }));

    expect(intake).toMatchObject({ kind: 'snapshot', leftOut: 44 });
    expect(intake.kind === 'snapshot' ? intake.views : []).toHaveLength(256);
  });
});
