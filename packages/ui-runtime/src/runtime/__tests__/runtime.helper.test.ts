import { describe, expect, it, vi } from 'vitest';
import type { OptionalSurface, WidthClass } from '../../catalogue/catalogue.types.js';
import {
  closedEntry,
  entryEvent,
  openedEntry,
  patchEntry,
  putEntry,
  removedEntry,
  snapshotEvent,
  snapshotView,
} from '../../testing/view-entries.fake.js';
import { fakeViewFeed } from '../../testing/view-feed.fake.js';
import { createUiRuntime } from '../runtime.helper.js';
import type { ViewFeedEvent } from '../runtime.types.js';

const text = (content: string) => ({ type: 'text', id: 't', content });
const mainRef = { owner: { by: 'extension', extension: 'build' }, key: 'main' } as const;

function start(
  options: {
    surfaces?: OptionalSurface[];
    widthClass?: WidthClass;
    initial?: ViewFeedEvent[];
  } = {},
) {
  const driver = fakeViewFeed(options.initial ? { deliverOnSubscribe: options.initial } : {});
  const runtime = createUiRuntime({
    feed: driver.feed,
    capabilities: { components: [], surfaces: options.surfaces ?? [] },
    ...(options.widthClass && { widthClass: options.widthClass }),
  });

  return { ...driver, runtime };
}

const keysOf = (views: readonly { key: string }[]) => views.map(({ key }) => key);

describe('the views store', () => {
  it('folds a snapshot a source delivers the moment it is subscribed to', () => {
    const { runtime } = start({
      initial: [snapshotEvent({ views: [snapshotView({ root: text('hello') })] })],
    });

    expect(runtime.view(mainRef)).toMatchObject({ rev: 1, root: { content: 'hello' } });
  });

  it('applies a put, a patch and a removal in order, through the protocol’s fold', () => {
    const { runtime, emit } = start();

    emit(entryEvent(putEntry({ root: text('one') })));
    emit(
      entryEvent(
        patchEntry({
          rev: 2,
          ops: [{ op: 'replace', id: 't', with: text('two') }],
        }),
      ),
    );

    expect(runtime.view(mainRef)).toMatchObject({ rev: 2, root: { content: 'two' } });

    emit(entryEvent(removedEntry({})));

    expect(runtime.view(mainRef)).toBeUndefined();
    expect(runtime.views('transcript')).toEqual([]);
  });

  it('starts from nothing at an opened entry and leaves nothing at a closed one', () => {
    const { runtime, emit } = start();

    emit(entryEvent(putEntry({ root: text('x') })));
    emit(entryEvent(openedEntry()));

    expect(runtime.views('transcript')).toEqual([]);

    emit(entryEvent(putEntry({ root: text('x') })));
    emit(entryEvent(closedEntry()));

    expect(runtime.views('transcript')).toEqual([]);
  });

  it('exposes each view’s root resolved for this UI, for its width class', () => {
    const table = {
      type: 'table',
      id: 'tbl',
      columns: [
        { key: 'a', label: 'A', priority: 1 },
        { key: 'b', label: 'B', priority: 3 },
      ],
      rows: [{ id: 'r1', cells: { a: 'x', b: 'y' } }],
    };
    const narrow = start({ widthClass: 'narrow' });
    const wide = start({ widthClass: 'wide' });

    for (const { emit } of [narrow, wide]) emit(entryEvent(putEntry({ root: table })));

    expect(narrow.runtime.view(mainRef)?.root).toMatchObject({ columns: [{ key: 'a' }] });
    expect(wide.runtime.view(mainRef)?.root).toMatchObject({
      columns: [{ key: 'a' }, { key: 'b' }],
    });
    expect(narrow.runtime.widthClass()).toBe('narrow');
    expect(
      createUiRuntime({
        feed: fakeViewFeed().feed,
        capabilities: { components: [], surfaces: [] },
      }).widthClass(),
    ).toBe('medium');
  });
});

describe('the transcript is ordered by placedAt', () => {
  it('orders views by where each was first placed, whatever order they arrive in', () => {
    const { runtime, emit } = start();

    emit(entryEvent(putEntry({ key: 'b', order: 20, root: text('b') })));
    emit(entryEvent(putEntry({ key: 'a', order: 10, root: text('a') })));
    emit(entryEvent(putEntry({ key: 'c', order: 15, root: text('c') })));

    expect(keysOf(runtime.views('transcript'))).toEqual(['a', 'c', 'b']);
  });

  it('keeps a view where it was first placed when it is put again with a later order', () => {
    const { runtime, emit } = start();

    emit(entryEvent(putEntry({ key: 'a', order: 10, root: text('a') })));
    emit(entryEvent(putEntry({ key: 'b', order: 20, root: text('b') })));
    emit(entryEvent(putEntry({ key: 'a', rev: 2, order: 99, root: text('a2') })));

    expect(keysOf(runtime.views('transcript'))).toEqual(['a', 'b']);
    expect(runtime.views('transcript')[0]).toMatchObject({ placedAt: 10, rev: 2 });
  });

  it('orders a snapshot’s views by placedAt too, and ties by owner and key', () => {
    const { runtime } = start({
      initial: [
        snapshotEvent({
          views: [
            snapshotView({ key: 'z', placedAt: 30, root: text('z') }),
            snapshotView({ key: 'y', owner: 'harness', placedAt: 5, root: text('y') }),
            snapshotView({ key: 'x', placedAt: 30, root: text('x') }),
          ],
        }),
      ],
    });

    expect(keysOf(runtime.views('transcript'))).toEqual(['y', 'x', 'z']);
  });
});

describe('a change notifies only the views it changed', () => {
  function twoViews() {
    const started = start();
    const first = vi.fn();
    const second = vi.fn();

    started.emit(entryEvent(putEntry({ key: 'a', order: 1, root: text('a') })));
    started.emit(entryEvent(putEntry({ key: 'b', order: 2, root: text('b') })));
    started.runtime.subscribeView({ ref: { ...mainRef, key: 'a' }, listener: first });
    started.runtime.subscribeView({ ref: { ...mainRef, key: 'b' }, listener: second });

    return { ...started, first, second };
  }

  it('does not call another view’s listener when a view is put again', () => {
    const { emit, first, second } = twoViews();

    emit(entryEvent(putEntry({ key: 'a', rev: 2, root: text('a2') })));

    expect(first).toHaveBeenCalledTimes(1);
    expect(second).not.toHaveBeenCalled();
  });

  it('does not call another view’s listener when a view is patched', () => {
    const { emit, first, second } = twoViews();

    emit(
      entryEvent(
        patchEntry({ key: 'b', rev: 2, ops: [{ op: 'replace', id: 't', with: text('b2') }] }),
      ),
    );

    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('keeps the objects of the views that did not change', () => {
    const { runtime, emit } = twoViews();
    const before = runtime.view({ ...mainRef, key: 'b' });

    emit(entryEvent(putEntry({ key: 'a', rev: 2, root: text('a2') })));

    expect(runtime.view({ ...mainRef, key: 'b' })).toBe(before);
  });

  it('calls a view’s listener when it is removed, and the listener of a view that has not appeared yet when it does', () => {
    const { runtime, emit, first } = twoViews();
    const later = vi.fn();

    runtime.subscribeView({ ref: { ...mainRef, key: 'later' }, listener: later });
    emit(entryEvent(removedEntry({ key: 'a' })));
    emit(entryEvent(putEntry({ key: 'later', order: 3, root: text('l') })));

    expect(first).toHaveBeenCalledTimes(1);
    expect(runtime.view({ ...mainRef, key: 'a' })).toBeUndefined();
    expect(later).toHaveBeenCalledTimes(1);
  });

  it('calls a surface’s listeners only for a change on that surface', () => {
    const { runtime, emit } = start({ surfaces: ['panel'] });
    const transcript = vi.fn();
    const panel = vi.fn();

    runtime.subscribeSurface({ surface: 'transcript', listener: transcript });
    runtime.subscribeSurface({ surface: 'panel', listener: panel });
    emit(entryEvent(putEntry({ root: text('x'), surface: 'panel', extra: { title: 'P' } })));

    expect(panel).toHaveBeenCalledTimes(1);
    expect(transcript).not.toHaveBeenCalled();
  });

  it('keeps the same array for a surface until something on it changes', () => {
    const { runtime, emit } = twoViews();
    const before = runtime.views('transcript');

    emit(entryEvent(putEntry({ key: 'zz', order: 9, surface: 'transcript', root: text('z') })));

    expect(runtime.views('transcript')).not.toBe(before);
    expect(runtime.views('panel')).toBe(runtime.views('panel'));
  });

  it('calls no one when a snapshot repeats what is held, and only the views that differ otherwise', () => {
    const { emit, first, second } = twoViews();
    const view = (key: string, content: string) =>
      snapshotView({ key, placedAt: key === 'a' ? 1 : 2, root: text(content) });

    emit(snapshotEvent({ views: [view('a', 'a'), view('b', 'b')] }));

    expect(first).not.toHaveBeenCalled();
    expect(second).not.toHaveBeenCalled();

    emit(snapshotEvent({ views: [view('a', 'a'), view('b', 'changed')] }));

    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });
});

describe('unsubscribing and closing leave nothing behind', () => {
  it('stops calling a listener that unsubscribed, and leaves no registration', () => {
    const { runtime, emit } = start();
    const listener = vi.fn();
    const unsubscribe = runtime.subscribeView({ ref: mainRef, listener });

    unsubscribe();
    unsubscribe();
    emit(entryEvent(putEntry({ root: text('x') })));

    expect(listener).not.toHaveBeenCalled();
  });

  it('honours a listener that unsubscribes another during a notification', () => {
    const { runtime, emit } = start();
    const second = vi.fn();
    let stopSecond: () => void = () => undefined;

    runtime.subscribeView({ ref: mainRef, listener: () => stopSecond() });
    stopSecond = runtime.subscribeView({ ref: mainRef, listener: second });
    emit(entryEvent(putEntry({ root: text('x') })));

    expect(second).not.toHaveBeenCalled();
  });

  it('close stops the feed, drops every listener and ignores what a feed still delivers', () => {
    const { runtime, emit, listening } = start();
    const listener = vi.fn();
    const onSurface = vi.fn();

    runtime.subscribeView({ ref: mainRef, listener });
    runtime.subscribeSurface({ surface: 'transcript', listener: onSurface });

    expect(listening()).toBe(1);

    runtime.close();
    emit(entryEvent(putEntry({ root: text('x') })));

    expect(listening()).toBe(0);
    expect(listener).not.toHaveBeenCalled();
    expect(onSurface).not.toHaveBeenCalled();
    expect(runtime.view(mainRef)).toBeUndefined();
    expect(runtime.subscribeView({ ref: mainRef, listener })).toBeTypeOf('function');
  });

  it('delivers nothing to a feed that ignores its unsubscribe once closed', () => {
    const listeners: ((event: ViewFeedEvent) => void)[] = [];
    const runtime = createUiRuntime({
      feed: {
        subscribe: (listener) => {
          listeners.push(listener);

          return () => undefined;
        },
        requestSnapshot: () => undefined,
      },
      capabilities: { components: [], surfaces: [] },
    });

    runtime.close();
    listeners[0]?.(entryEvent(putEntry({ root: text('x') })));

    expect(runtime.views('transcript')).toEqual([]);
    expect(runtime.diagnostics().invalidEvents).toBe(0);
  });
});

describe('resync', () => {
  const held = [entryEvent(putEntry({ root: text('one') }))];

  it.each([
    ['a patch for a revision it skipped', patchEntry({ rev: 5, ops: [{ op: 'remove', id: 't' }] })],
    [
      'a patch for a view it does not hold',
      patchEntry({ key: 'other', rev: 2, ops: [{ op: 'remove', id: 't' }] }),
    ],
    ['a put of a revision it already has', putEntry({ rev: 1, root: text('again') })],
  ])('asks for the snapshot again on %s, and keeps its views', (_, entry) => {
    const { runtime, emit, snapshotRequests } = start();

    for (const event of held) emit(event);

    emit(entryEvent(entry));

    expect(snapshotRequests()).toBe(1);
    expect(runtime.view(mainRef)).toMatchObject({ rev: 1, root: { content: 'one' } });
    expect(runtime.diagnostics().resyncRequests).toBe(1);
  });

  it('ignores entries, counted, until the snapshot arrives, then applies the ones after it', () => {
    const { runtime, emit, snapshotRequests } = start();

    for (const event of held) emit(event);

    emit(entryEvent(patchEntry({ rev: 5, ops: [{ op: 'remove', id: 't' }] })));
    emit(entryEvent(putEntry({ rev: 2, root: text('two') })));
    emit(entryEvent(putEntry({ rev: 3, root: text('three') })));

    expect(snapshotRequests()).toBe(1);
    expect(runtime.diagnostics().droppedWhileResyncing).toBe(2);
    expect(runtime.view(mainRef)).toMatchObject({ rev: 1 });

    emit(snapshotEvent({ views: [snapshotView({ rev: 4, root: text('four') })] }));
    emit(entryEvent(putEntry({ rev: 5, root: text('five') })));

    expect(runtime.view(mainRef)).toMatchObject({ rev: 5, root: { content: 'five' } });
    expect(snapshotRequests()).toBe(1);
  });

  it('does not ask again for a refusal no snapshot would cure, and counts it by code', () => {
    const { runtime, emit, snapshotRequests } = start();
    const unknownInACell = {
      type: 'table',
      columns: [{ key: 'a', label: 'A' }],
      rows: [{ id: 'r1', cells: { a: { type: 'sparkline' } } }],
    };

    emit(entryEvent(putEntry({ root: text('one') })));
    emit(entryEvent(patchEntry({ rev: 2, ops: [{ op: 'remove', id: 'nope' }] })));

    expect(snapshotRequests()).toBe(0);
    expect(runtime.diagnostics().refusedEntries).toEqual({ unknown_id: 1 });

    // The protocol refuses a view with a component this version does not know where only a core
    // one fits, whole, and the runtime counts it apart from damage.
    emit(entryEvent(putEntry({ key: 'future', root: unknownInACell })));

    expect(runtime.view({ ...mainRef, key: 'future' })).toBeUndefined();
    expect(runtime.diagnostics().unknownComponentViews).toBe(1);
    expect(runtime.diagnostics().invalidEvents).toBe(0);
  });
});

describe('surfaces the UI does not draw (spec §8.1)', () => {
  const surfaces = ['status', 'panel', 'notification'] as const;
  const bar = { type: 'progress', id: 'p', state: 'running', value: 0.5 };
  const table = { type: 'table', id: 'tbl', columns: [{ key: 'a', label: 'A' }], rows: [] };
  const titled = { title: 'T' };

  function placed(params: { declared: string; root: unknown; draws: OptionalSurface[] }) {
    const { runtime, emit } = start({ surfaces: params.draws });
    const extra = params.declared === 'notification' ? { ...titled, ttl: 5_000 } : titled;

    emit(
      entryEvent(
        putEntry({
          root: params.root,
          surface: params.declared,
          extra: params.declared === 'status' ? {} : extra,
        }),
      ),
    );

    return runtime.view(mainRef);
  }

  it('places each view where it is declared when the UI draws that surface', () => {
    for (const declared of surfaces) {
      expect(placed({ declared, root: bar, draws: [...surfaces] })).toMatchObject({
        surface: declared,
        declaredSurface: declared,
      });
    }
  });

  it('places a status, a panel and a notification in the transcript when the UI has no other surface', () => {
    for (const declared of surfaces) {
      expect(placed({ declared, root: bar, draws: [] })).toMatchObject({
        surface: 'transcript',
        declaredSurface: declared,
      });
    }
  });

  it('flashes a notification on the status line when the UI has one and the root fits, else the transcript', () => {
    expect(placed({ declared: 'notification', root: bar, draws: ['status'] })?.surface).toBe(
      'status',
    );
    expect(placed({ declared: 'notification', root: table, draws: ['status'] })?.surface).toBe(
      'transcript',
    );
  });

  it('puts a status view whose root a one-line status cannot hold in the transcript', () => {
    expect(placed({ declared: 'status', root: table, draws: ['status'] })?.surface).toBe(
      'transcript',
    );
    expect(
      placed({
        declared: 'status',
        root: { type: 'stack', children: [bar, text('x')] },
        draws: ['status'],
      })?.surface,
    ).toBe('status');
  });

  it('lists a placed view on the surface it was placed on, not the one it declared', () => {
    const { runtime, emit } = start();

    emit(entryEvent(putEntry({ root: bar, surface: 'status' })));

    expect(keysOf(runtime.views('transcript'))).toEqual(['main']);
    expect(runtime.views('status')).toEqual([]);
  });
});

describe('what the feed delivers is never trusted', () => {
  it('never throws on a hostile event, and counts it without saying what it held', () => {
    const { runtime, emit } = start();
    let deep: unknown = { type: 'text', content: 'x' };

    for (let level = 0; level < 100_000; level += 1) deep = { type: 'stack', children: [deep] };

    const hostile: unknown[] = [
      undefined,
      null,
      42,
      'entry',
      [],
      {},
      { type: 'entry' },
      { type: 'entry', entry: 7 },
      { type: 'snapshot', snapshot: { views: 'no' } },
      entryEvent(putEntry({ root: deep })),
      entryEvent(putEntry({ root: text('x'.repeat(300_000)) })),
      entryEvent({ ...putEntry({ root: text('x') }), __proto__: { polluted: true }, extra: 1n }),
    ];

    for (const event of hostile) expect(() => emit(event as ViewFeedEvent)).not.toThrow();

    expect(runtime.views('transcript')).toEqual([]);
    expect(runtime.diagnostics().invalidEvents).toBe(hostile.length);
    expect(JSON.stringify(runtime.diagnostics())).not.toContain('xxxx');
  });

  it('keeps the views it holds when an event is invalid', () => {
    const { runtime, emit } = start();

    emit(entryEvent(putEntry({ root: text('kept') })));
    emit(entryEvent({ type: 'view_put' }));

    expect(runtime.view(mainRef)).toMatchObject({ root: { content: 'kept' } });
  });

  it('keeps the valid views of a snapshot, leaving out and counting the rest', () => {
    const { runtime, diagnostics } = (() => {
      const started = start({
        initial: [
          snapshotEvent({
            views: [
              snapshotView({ key: 'ok', root: text('ok') }),
              snapshotView({ key: 'ok', root: text('a repeat') }),
              snapshotView({
                key: 'bad',
                root: {
                  type: 'table',
                  columns: [{ key: 'a', label: 'A' }],
                  rows: [{ id: 'r1', cells: { a: { type: 'sparkline' } } }],
                },
              }),
              snapshotView({ key: 'worse', rev: 0, root: text('x') }),
              'not a view',
            ],
          }),
        ],
      });

      return { runtime: started.runtime, diagnostics: started.runtime.diagnostics() };
    })();

    expect(keysOf(runtime.views('transcript'))).toEqual(['ok']);
    expect(runtime.view({ ...mainRef, key: 'ok' })).toMatchObject({ root: { content: 'ok' } });
    expect(diagnostics.invalidSnapshotViews).toBe(3);
    expect(diagnostics.unknownComponentViews).toBe(1);
  });
});
