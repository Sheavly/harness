import { describe, expect, it } from 'vitest';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import type { ViewsState } from '@sheavly/protocol/views/views.types';
import { AnswerError, ChannelFailedError, RefusedError } from '../../errors/client.errors.js';
import { endedAs } from '../../testing/frames.fake.js';
import { DROP, served } from '../../testing/subscription-server.fake.js';
import type { FakeRefusal, SentFrames, ServedSubscription } from '../../testing/testing.types.js';
import {
  viewPatchFrame,
  viewPutFrame,
  viewRecord,
  viewRemovedFrame,
  viewsOpened,
  viewsSnapshot,
} from '../../testing/views-frames.fake.js';
import { MAX_VIEWS_RESYNCS, VIEWS_RESYNC_WINDOW_MS } from '../views.constants.js';
import type { ViewsFrameEvent } from '../views.types.js';
import { watchViews } from '../watch-views.helper.js';

const ID = conversationIdSchema.parse('00000000-0000-4000-8000-0000000000ab');

const OVER = endedAs({ name: 'views', reason: 'completed' });
const NOT_FOUND: FakeRefusal = { refuse: { status: 404, code: 'not_found' } };
const A_FIRST = viewsSnapshot({ n: 1, views: [viewRecord({ key: 'a', rev: 1, content: 'one' })] });
/** A patch of `a` that is next after its first revision, and one that skips a revision. */
const A_NEXT = viewPatchFrame({ n: 2, key: 'a', rev: 2, content: 'two' });
const A_GAP = viewPatchFrame({ n: 2, key: 'a', rev: 4, content: 'gap' });
/** A patch no writer would have written: it removes a component that is not there. */
const HOSTILE = viewPatchFrame({ n: 2, key: 'a', rev: 2, ops: [{ op: 'remove', id: 'nowhere' }] });

type Watching = {
  world: ServedSubscription;
  onChange?: (views: ViewsState) => void;
  onFrame?: (event: ViewsFrameEvent) => void;
  signal?: AbortSignal;
  now?: () => number;
};

const startWatch = (params: Watching) =>
  watchViews({
    client: params.world.client,
    id: ID,
    onChange: params.onChange ?? (() => undefined),
    signal: params.signal ?? new AbortController().signal,
    ...(params.onFrame && { onFrame: params.onFrame }),
    ...(params.now && { now: params.now }),
  });

/** Watches to the end, and answers the views it ended with and each state it was told of. */
async function watched(world: ServedSubscription) {
  const changes: ViewsState[] = [];
  const watch = await startWatch({ world, onChange: (views) => changes.push(views) });

  await watch.ended;

  return { views: watch.views(), changes };
}

/** The views as a test reads them: each key, its revision and the title's text. */
const summary = (state: ViewsState) =>
  state.views.map(
    ({ key, rev, root }) =>
      `${key}@${String(rev)} ${/"content":"([^"]*)"/.exec(JSON.stringify(root))?.[1] ?? ''}`,
  );

const asked = (world: ServedSubscription) =>
  world.asked().map(({ subscriptions }) => subscriptions[0]?.from);

/** Serves `connection` over and over, and expects the watch to fail once the limit is passed. */
async function expectGivesUpAtTheLimit(connection: () => SentFrames) {
  const world = served({ connections: Array.from({ length: MAX_VIEWS_RESYNCS + 3 }, connection) });
  // A clock that stands still: every refusal is within the window.
  const watch = await startWatch({ world, now: () => 0 });

  await expect(watch.ended).rejects.toBeInstanceOf(AnswerError);
  expect(world.asked()).toHaveLength(MAX_VIEWS_RESYNCS + 1);
}

describe('watchViews', () => {
  it('is the snapshot with each entry folded in, in order, and tells of each change but the opening of none', async () => {
    const world = served({
      connections: [
        [
          viewsOpened,
          viewsSnapshot({ n: 1, views: [viewRecord({ key: 'a', rev: 1, content: 'one' })] }),
          viewPutFrame({ n: 2, key: 'b', rev: 1, content: 'b' }),
          viewPatchFrame({ n: 3, key: 'a', rev: 2, content: 'two' }),
          viewRemovedFrame({ n: 4, key: 'b' }),
          OVER,
        ],
      ],
    });

    const { views, changes } = await watched(world);

    expect(summary(views)).toEqual(['a@2 two']);
    // The opening came first, on views that are none: nothing changed, nothing was told.
    expect(changes.map(summary)).toEqual([
      ['a@1 one'],
      ['a@1 one', 'b@1 b'],
      ['a@2 two', 'b@1 b'],
      ['a@2 two'],
    ]);
    expect(world.asked()).toEqual([{ subscriptions: [{ channel: 'views', from: 'snapshot' }] }]);
  });

  it('is, after a dropped connection, what a snapshot of that moment gives: resumed after the last entry, nothing missed or told twice', async () => {
    const resumed = served({
      connections: [
        [A_FIRST, A_NEXT, DROP],
        // The server may replay the entry the client holds: it is dropped by its cursor.
        [A_NEXT, viewPutFrame({ n: 3, key: 'b', rev: 1, content: 'b' }), OVER],
      ],
    });
    const fresh = served({
      connections: [
        [
          viewsSnapshot({
            n: 3,
            views: [
              viewRecord({ key: 'a', rev: 2, content: 'two' }),
              viewRecord({ key: 'b', rev: 1, content: 'b' }),
            ],
          }),
          OVER,
        ],
      ],
    });

    const { views, changes } = await watched(resumed);

    expect(summary(views)).toEqual(summary((await watched(fresh)).views));
    expect(changes).toHaveLength(3);
    expect(asked(resumed)).toEqual(['snapshot', 's2']);
  });

  it('asks again from the snapshot when the server no longer holds its position, and the views it gives replace its own', async () => {
    const world = served({
      connections: [
        [A_FIRST, viewPutFrame({ n: 2, key: 'gone', rev: 1, content: 'x' }), DROP],
        { refuse: { status: 422, code: 'cursor_out_of_range' } },
        [viewsSnapshot({ n: 9, views: [viewRecord({ key: 'a', rev: 7, content: 'now' })] }), OVER],
      ],
    });

    const { views } = await watched(world);

    expect(summary(views)).toEqual(['a@7 now']);
    expect(asked(world)).toEqual(['snapshot', 's2', 'snapshot']);
  });

  it('ignores an entry that is not newer than the view it has: told again, it changes nothing', async () => {
    const world = served({
      connections: [
        [A_FIRST, A_NEXT, viewPutFrame({ n: 3, key: 'a', rev: 1, content: 'old' }), OVER],
      ],
    });

    const { views, changes } = await watched(world);

    expect(summary(views)).toEqual(['a@2 two']);
    expect(changes).toHaveLength(2);
    expect(world.asked()).toHaveLength(1);
  });

  it.each([
    ['skips a revision (out_of_order)', A_GAP],
    ['is for a view it does not hold (unknown_view)', viewRemovedFrame({ n: 2, key: 'ghost' })],
  ])(
    'asks again from the snapshot for an entry that %s, and the views it gives replace its own',
    async (_title, entry) => {
      const world = served({
        connections: [
          [A_FIRST, entry, OVER],
          [
            viewsSnapshot({ n: 5, views: [viewRecord({ key: 'a', rev: 4, content: 'now' })] }),
            OVER,
          ],
        ],
      });
      const frames: ViewsFrameEvent[] = [];

      const watch = await startWatch({ world, onFrame: (event) => frames.push(event) });

      await watch.ended;

      expect(summary(watch.views())).toEqual(['a@4 now']);
      expect(asked(world)).toEqual(['snapshot', 'snapshot']);
      // The refused entry was not taken, so it was not handed on either.
      expect(frames.map(({ type }) => type)).toEqual(['snapshot', 'snapshot']);
    },
  );

  it('fails with an AnswerError once the views are asked for afresh more than the limit in a row, without an entry taken between', async () => {
    await expectGivesUpAtTheLimit(() => [A_FIRST, A_GAP, OVER]);
  });

  it('does not start the count afresh for an entry that changes nothing: a stale one between two refusals is no progress', async () => {
    // Each connection: a snapshot, a stale entry (taken, changes nothing), an entry that parts them.
    const cycle = () => [
      viewsSnapshot({ n: 1, views: [viewRecord({ key: 'a', rev: 5, content: 'five' })] }),
      viewPutFrame({ n: 2, key: 'a', rev: 3, content: 'old' }),
      viewPatchFrame({ n: 3, key: 'ghost', rev: 2, content: 'x' }),
      OVER,
    ];

    await expectGivesUpAtTheLimit(cycle);
  });

  it('fails for a server that alternates an entry that changes the views with one that parts them: no entry resets the count', async () => {
    // A put of a new key (changes the views), then a patch of an unknown view (asks for a resync).
    const alternating = () => [
      A_FIRST,
      viewPutFrame({ n: 2, key: 'fresh', rev: 1, content: 'new' }),
      viewPatchFrame({ n: 3, key: 'ghost', rev: 2, content: 'x' }),
      OVER,
    ];

    await expectGivesUpAtTheLimit(alternating);
  });

  it('does not fail for refusals spread wider than the window: only those within it are counted', async () => {
    let clock = 0;
    const parted = () => [A_FIRST, A_GAP, OVER];
    const world = served({
      connections: [...Array.from({ length: MAX_VIEWS_RESYNCS * 4 }, parted), [A_FIRST, OVER]],
    });
    // The clock is read once per refusal; each is a half window after the one before.
    const now = () => (clock += VIEWS_RESYNC_WINDOW_MS / 2);
    const watch = await startWatch({ world, now });

    await expect(watch.ended).resolves.toBeUndefined();

    expect(summary(watch.views())).toEqual(['a@1 one']);
    expect(world.asked()).toHaveLength(MAX_VIEWS_RESYNCS * 4 + 1);
  });

  it('counts the refusals of each watch on its own', async () => {
    const parted = () => [A_FIRST, A_GAP, OVER];
    const connections = () => [
      ...Array.from({ length: MAX_VIEWS_RESYNCS }, parted),
      [A_FIRST, OVER],
    ];

    for (const world of [
      served({ connections: connections() }),
      served({ connections: connections() }),
    ]) {
      await expect(watched(world)).resolves.toBeDefined();
    }
  });

  it('fails with an AnswerError for an entry no writer would have written, keeps the views it had and does not ask again', async () => {
    const world = served({ connections: [[A_FIRST, HOSTILE, OVER]] });
    const frames: ViewsFrameEvent[] = [];
    const watch = await startWatch({ world, onFrame: (event) => frames.push(event) });

    await expect(watch.ended).rejects.toBeInstanceOf(AnswerError);
    expect(summary(watch.views())).toEqual(['a@1 one']);
    expect(frames.map(({ type }) => type)).toEqual(['snapshot']);
    expect(world.asked()).toHaveLength(1);
  });

  it('keeps no part of an entry the fold refuses: the views are as they were, object and all', async () => {
    const world = served({ connections: [[A_FIRST, HOSTILE, OVER]] });
    const held: ViewsState[] = [];
    const watch = await startWatch({ world, onChange: (views) => held.push(views) });

    await expect(watch.ended).rejects.toBeInstanceOf(AnswerError);

    // The very object the snapshot made, not a copy nor a partly changed one.
    expect(held).toHaveLength(1);
    expect(watch.views()).toBe(held[0]);
    expect(summary(watch.views())).toEqual(['a@1 one']);
  });

  it('rejects `ended` when the views channel ends failed (its conversation closed): nothing more will come', async () => {
    const world = served({
      connections: [[A_FIRST, endedAs({ name: 'views', reason: 'failed' })]],
    });

    await expect(watched(world)).rejects.toBeInstanceOf(ChannelFailedError);
    expect(world.asked()).toHaveLength(1);
  });

  it('refuses the first connection at once, as a server without a views channel does', async () => {
    const world = served({ connections: [NOT_FOUND] });

    await expect(startWatch({ world })).rejects.toMatchObject({
      name: 'RefusedError',
      status: 404,
      code: 'not_found',
    });
    expect(world.asked()).toHaveLength(1);
  });

  it('rejects `ended` with a refusal on a later connection, which asking again would not change', async () => {
    const world = served({ connections: [[A_FIRST, DROP], NOT_FOUND] });

    await expect(watched(world)).rejects.toBeInstanceOf(RefusedError);
    expect(world.asked()).toHaveLength(2);
  });

  it('ends quietly when its signal aborts, with the views it had', async () => {
    const world = served({ connections: [[A_FIRST, A_NEXT]] });
    const leave = new AbortController();
    // The caller leaves as it is told of the first views.
    const watch = await startWatch({ world, onChange: () => leave.abort(), signal: leave.signal });

    await expect(watch.ended).resolves.toBeUndefined();

    expect(world.asked()).toHaveLength(1);
    expect(summary(watch.views())[0]).toMatch(/^a@\d /);
  });

  it('tells `onFrame` of each snapshot and entry once, in order, before `onChange` of what it changed, across a drop', async () => {
    const world = served({
      connections: [
        [viewsOpened, A_FIRST, A_NEXT, DROP],
        [A_NEXT, viewPutFrame({ n: 3, key: 'b', rev: 1, content: 'b' }), OVER],
      ],
    });
    const told: string[] = [];

    const watch = await startWatch({
      world,
      onFrame: (event) =>
        told.push(
          event.type === 'snapshot' ? `snapshot ${event.snapshot.cursor}` : event.entry.cursor,
        ),
      onChange: () => told.push('change'),
    });

    await watch.ended;

    expect(told).toEqual(['s0', 'snapshot s1', 'change', 's2', 'change', 's3', 'change']);
  });

  it('hands `onFrame` a snapshot whose views it cannot empty: they are the watch’s own state', async () => {
    const world = served({ connections: [[A_FIRST, OVER]] });
    const watch = await startWatch({
      world,
      onFrame: (event) => {
        if (event.type !== 'snapshot') return;

        const { views } = event.snapshot;

        expect(() => {
          views.length = 0;
        }).toThrow(TypeError);
      },
    });

    await watch.ended;

    expect(summary(watch.views())).toEqual(['a@1 one']);
  });

  it('asks for the snapshot again on `resync()`, which replaces the views', async () => {
    // The first connection holds at the gate until the test has called `resync()`, so the call
    // lands while the connection is open whatever the order of the promises around it.
    const gate = Promise.withResolvers<undefined>();
    const world = served({
      connections: [
        [A_FIRST, A_NEXT, gate.promise, viewPutFrame({ n: 3, key: 'b', rev: 1, content: 'b' })],
        [viewsSnapshot({ n: 9, views: [viewRecord({ key: 'z', rev: 3, content: 'z' })] }), OVER],
      ],
    });
    const watch = await startWatch({ world });

    watch.resync();
    gate.resolve(undefined);
    await watch.ended;

    expect(summary(watch.views())).toEqual(['z@3 z']);
    expect(asked(world)).toEqual(['snapshot', 'snapshot']);
  });

  it('does nothing on `resync()` once it has ended', async () => {
    const world = served({ connections: [[A_FIRST, OVER]] });
    const watch = await startWatch({ world });

    await watch.ended;
    watch.resync();

    expect(world.asked()).toHaveLength(1);
    expect(summary(watch.views())).toEqual(['a@1 one']);
  });
});
