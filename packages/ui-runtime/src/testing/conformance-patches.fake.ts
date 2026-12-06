import type { Fixture } from '../conformance/conformance.types.js';
import { feedFixture, rootStack, textWithId } from './conformance-build.fake.js';
import {
  entryEvent,
  patchEntry,
  putEntry,
  removedEntry,
  snapshotEvent,
  snapshotView,
} from './view-entries.fake.js';

const title = (content: string) => textWithId({ id: 'title', content });

/** Patches: replace, append (to children, a table's rows, a log's lines) and remove. */
function patchOpFixtures(): Fixture[] {
  const put = (root: unknown) => entryEvent(putEntry({ root }));
  const patch = (ops: unknown[]) => entryEvent(patchEntry({ rev: 2, ops }));

  return [
    feedFixture({
      name: 'patch/replace',
      covers: ['stack', 'text', 'patch/replace'],
      events: [
        put(rootStack([title('one')])),
        patch([{ op: 'replace', id: 'title', with: title('two') }]),
      ],
      expect: { text: ['two'], absent: ['one'] },
    }),
    feedFixture({
      name: 'patch/append-children',
      covers: ['stack', 'text', 'patch/append'],
      events: [
        put(rootStack([textWithId({ id: 'a', content: 'first' })])),
        patch([{ op: 'append', id: 'root', items: [{ type: 'text', content: 'second' }] }]),
      ],
      expect: { text: ['first', 'second'], order: ['first', 'second'] },
    }),
    feedFixture({
      name: 'patch/append-table-rows',
      covers: ['table', 'patch/append'],
      events: [
        put({
          type: 'table',
          id: 'tbl',
          columns: [{ key: 'name', label: 'Name' }],
          rows: [{ id: 'r1', cells: { name: 'first row' } }],
        }),
        patch([{ op: 'append', id: 'tbl', items: [{ id: 'r2', cells: { name: 'second row' } }] }]),
      ],
      expect: { text: ['first row', 'second row'], order: ['first row', 'second row'] },
    }),
    feedFixture({
      name: 'patch/append-log-lines',
      covers: ['log', 'patch/append'],
      events: [
        put({ type: 'log', id: 'out', lines: [{ text: [{ text: 'line one' }] }] }),
        patch([{ op: 'append', id: 'out', items: [{ text: [{ text: 'line two' }] }] }]),
      ],
      expect: { text: ['line one', 'line two'], order: ['line one', 'line two'] },
    }),
    feedFixture({
      name: 'patch/remove',
      covers: ['stack', 'text', 'patch/remove'],
      events: [
        put(
          rootStack([
            textWithId({ id: 'keep', content: 'kept' }),
            textWithId({ id: 'gone', content: 'gone' }),
          ]),
        ),
        patch([{ op: 'remove', id: 'gone' }]),
      ],
      expect: { text: ['kept'], absent: ['gone'] },
    }),
  ];
}

/** Revisions: a stale one is ignored, a skipped one waits for the snapshot, a removal removes. */
function revisionFixtures(): Fixture[] {
  const put = (params: { rev: number; content: string }) =>
    entryEvent(putEntry({ rev: params.rev, root: title(params.content) }));

  return [
    feedFixture({
      name: 'patch/stale-rev-ignored',
      covers: ['text', 'patch/stale'],
      events: [
        put({ rev: 1, content: 'one' }),
        put({ rev: 2, content: 'two' }),
        put({ rev: 1, content: 'stale' }),
      ],
      expect: { text: ['two'], absent: ['stale', 'one'] },
    }),
    feedFixture({
      name: 'patch/skipped-rev-waits-for-the-snapshot',
      covers: ['text', 'patch/resync'],
      events: [
        put({ rev: 1, content: 'one' }),
        entryEvent(
          patchEntry({ rev: 5, ops: [{ op: 'replace', id: 'title', with: title('skipped') }] }),
        ),
        put({ rev: 2, content: 'dropped while waiting' }),
        snapshotEvent({ views: [snapshotView({ rev: 6, root: title('from the snapshot') })] }),
      ],
      expect: {
        text: ['from the snapshot'],
        absent: ['one', 'skipped', 'dropped while waiting'],
      },
    }),
    feedFixture({
      name: 'patch/view-removed',
      covers: ['text', 'patch/removed'],
      events: [
        entryEvent(
          putEntry({ key: 'transient', order: 1, root: { type: 'text', content: 'transient' } }),
        ),
        entryEvent(
          putEntry({ key: 'lasting', order: 2, root: { type: 'text', content: 'lasting' } }),
        ),
        entryEvent(removedEntry({ key: 'transient' })),
      ],
      expect: { text: ['lasting'], absent: ['transient'] },
    }),
  ];
}

/** Placement: transcript views by where each was first placed; a snapshot replaces what is held. */
function placementFixtures(): Fixture[] {
  const view = (params: { key: string; order: number; content: string; rev?: number }) =>
    entryEvent(
      putEntry({
        key: params.key,
        order: params.order,
        rev: params.rev ?? 1,
        root: { type: 'text', content: params.content },
      }),
    );

  return [
    feedFixture({
      name: 'order/transcript-by-placedAt',
      covers: ['text', 'order/placedAt'],
      events: [
        view({ key: 'b', order: 20, content: 'second view' }),
        view({ key: 'a', order: 10, content: 'first view' }),
      ],
      expect: { text: ['first view', 'second view'], order: ['first view', 'second view'] },
    }),
    feedFixture({
      name: 'order/a-put-again-keeps-its-place',
      covers: ['text', 'order/placedAt'],
      events: [
        view({ key: 'a', order: 10, content: 'alpha' }),
        view({ key: 'b', order: 20, content: 'beta' }),
        view({ key: 'a', order: 99, rev: 2, content: 'alpha again' }),
      ],
      expect: { text: ['alpha again', 'beta'], order: ['alpha again', 'beta'] },
    }),
    feedFixture({
      name: 'snapshot/replaces-what-is-held',
      covers: ['text', 'snapshot/replace'],
      events: [
        view({ key: 'main', order: 1, content: 'old state' }),
        snapshotEvent({
          views: [snapshotView({ rev: 3, root: { type: 'text', content: 'new state' } })],
        }),
      ],
      expect: { text: ['new state'], absent: ['old state'] },
    }),
    feedFixture({
      name: 'snapshot/orders-its-views-by-placedAt',
      covers: ['text', 'snapshot/order', 'order/placedAt'],
      events: [
        snapshotEvent({
          views: [
            snapshotView({
              key: 'later',
              placedAt: 30,
              root: { type: 'text', content: 'came later' },
            }),
            snapshotView({
              key: 'early',
              placedAt: 5,
              root: { type: 'text', content: 'came early' },
            }),
          ],
        }),
      ],
      expect: { text: ['came early', 'came later'], order: ['came early', 'came later'] },
    }),
  ];
}

/** Everything about how a view changes over the channel. */
export function patchFixtures(): Fixture[] {
  return [...patchOpFixtures(), ...revisionFixtures(), ...placementFixtures()];
}
