import { describe, expect, it, vi } from 'vitest';
import {
  entryEvent,
  patchEntry,
  putEntry,
  snapshotEvent,
  snapshotView,
} from '../../testing/view-entries.fake.js';
import { fakeViewFeed } from '../../testing/view-feed.fake.js';
import { createUiRuntime } from '../runtime.helper.js';
import type { ViewFeed, ViewFeedEvent } from '../runtime.types.js';

const text = (content: string) => ({ type: 'text', id: 't', content });
const mainRef = { owner: { by: 'extension', extension: 'build' }, key: 'main' } as const;
const SECRET = 'SECRET-xyz';
const remove = [{ op: 'remove', id: 't' }];

/** A feed whose answer to a request for the snapshot is `answer`, given the way to deliver events. */
function answeringFeed(answer: (emit: (event: ViewFeedEvent) => void) => void) {
  const driver = fakeViewFeed();
  let requests = 0;
  const feed: ViewFeed = {
    subscribe: (listener) => driver.feed.subscribe(listener),
    requestSnapshot() {
      requests += 1;
      answer(driver.emit);
    },
  };
  const runtime = createUiRuntime({
    feed,
    capabilities: { components: [], surfaces: [] },
  });

  driver.emit(entryEvent(putEntry({ root: text('one') })));

  return { ...driver, runtime, requests: () => requests };
}

/** An entry the held view (revision 1) refuses with a request for the snapshot. */
const skipped = (position: number) =>
  entryEvent(patchEntry({ rev: position, position, ops: remove }));

const snapshotAt = (position: number) =>
  snapshotEvent({
    position,
    views: [snapshotView({ rev: position - 1, root: text('snap') })],
  });

describe('the sync state', () => {
  it('is resyncing from a refusal that asks for the snapshot until one arrives, and says so', () => {
    const { runtime, emit } = answeringFeed(() => undefined);
    const listener = vi.fn();

    runtime.subscribeState(listener);

    expect(runtime.state()).toBe('live');

    emit(skipped(5));

    expect(runtime.state()).toBe('resyncing');
    expect(listener).toHaveBeenCalledTimes(1);

    emit(skipped(6));

    expect(listener).toHaveBeenCalledTimes(1);

    emit(snapshotAt(5));

    expect(runtime.state()).toBe('live');
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('leaves the timeout to the app: a feed that never answers is asked once, then on resync()', () => {
    const { runtime, emit, requests } = answeringFeed(() => undefined);
    const listener = vi.fn();

    runtime.subscribeState(listener);
    emit(skipped(5));
    emit(skipped(6));
    emit(skipped(7));

    expect(requests()).toBe(1);
    expect(runtime.state()).toBe('resyncing');
    expect(runtime.diagnostics().droppedWhileResyncing).toBe(2);

    runtime.resync();

    expect(requests()).toBe(2);
    expect(runtime.state()).toBe('resyncing');
    expect(runtime.diagnostics().resyncRequests).toBe(2);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('enters resyncing on resync() from live, and does nothing once closed', () => {
    const { runtime, requests } = answeringFeed(() => undefined);
    const listener = vi.fn();

    runtime.subscribeState(listener);
    runtime.resync();

    expect(runtime.state()).toBe('resyncing');
    expect(requests()).toBe(1);
    expect(listener).toHaveBeenCalledTimes(1);

    runtime.close();
    runtime.resync();

    expect(requests()).toBe(1);
  });

  it('isolates a state listener that throws, and counts it', () => {
    const { runtime, emit } = answeringFeed(() => undefined);
    const after = vi.fn();

    runtime.subscribeState(() => {
      throw new Error(SECRET);
    });
    runtime.subscribeState(after);
    emit(skipped(5));

    expect(after).toHaveBeenCalledTimes(1);
    expect(runtime.diagnostics().listenerErrors).toBe(1);
    expect(JSON.stringify(runtime.diagnostics())).not.toContain(SECRET);
  });
});

describe('a feed that answers a request at once', () => {
  it('with the snapshot and the entry it replays: the entry the snapshot covers is no refusal', () => {
    const { runtime, emit, requests } = answeringFeed((deliver) => {
      deliver(snapshotAt(5));
      deliver(skipped(5));
    });

    emit(skipped(5));

    expect(requests()).toBe(1);
    expect(runtime.state()).toBe('live');
    expect(runtime.view(mainRef)).toMatchObject({ rev: 4, root: { content: 'snap' } });
    expect(runtime.diagnostics().staleEntries).toBe(1);
  });

  it('with a replay that is refused every time: bounded, no RangeError, and resyncing', () => {
    const { runtime, emit, requests } = answeringFeed((deliver) => {
      deliver(snapshotAt(5));
      deliver(skipped(9));
    });

    expect(() => emit(skipped(5))).not.toThrow();

    expect(requests()).toBe(3);
    expect(runtime.state()).toBe('resyncing');
    expect(runtime.diagnostics()).toMatchObject({ resyncRequests: 3, resyncsWithheld: 1 });

    // The app's own retry starts a new run, which the feed's answer ends the same way.
    runtime.resync();

    expect(requests()).toBe(7);
    expect(runtime.state()).toBe('resyncing');
  });

  it('counts a request an entry that applied in between made as a new run', () => {
    const { runtime, emit, requests } = answeringFeed((deliver) => deliver(snapshotAt(5)));

    for (const position of [5, 8, 11, 14, 17]) {
      emit(skipped(position));
      emit(entryEvent(putEntry({ rev: position, position: position + 1, root: text('ok') })));
    }

    expect(requests()).toBe(5);
    expect(runtime.diagnostics().resyncsWithheld).toBe(0);
  });
});

describe('the snapshot’s position', () => {
  it('ignores an entry it covers, counted, with no resync', () => {
    const { runtime, emit, requests } = answeringFeed(() => undefined);

    emit(snapshotAt(3));
    emit(entryEvent(putEntry({ rev: 2, position: 2, root: text('old') })));

    expect(requests()).toBe(0);
    expect(runtime.state()).toBe('live');
    expect(runtime.diagnostics().staleEntries).toBe(1);
    expect(runtime.view(mainRef)).toMatchObject({ root: { content: 'snap' } });
  });

  it('applies the entry right after it exactly once, and tells the listener once', () => {
    const { runtime, emit } = answeringFeed(() => undefined);
    const listener = vi.fn();

    emit(snapshotAt(3));
    runtime.subscribeView({ ref: mainRef, listener });
    emit(entryEvent(putEntry({ rev: 3, position: 4, root: text('next') })));

    expect(runtime.view(mainRef)).toMatchObject({ rev: 3, root: { content: 'next' } });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(runtime.diagnostics()).toMatchObject({ staleEntries: 0, resyncRequests: 0 });
  });
});

describe('a feed whose requestSnapshot throws', () => {
  it('is counted, never reaches the feed’s caller, and leaves the store resyncing', () => {
    const driver = fakeViewFeed();
    const runtime = createUiRuntime({
      feed: {
        subscribe: (listener) => driver.feed.subscribe(listener),
        requestSnapshot: () => {
          throw new Error(SECRET);
        },
      },
      capabilities: { components: [], surfaces: [] },
    });

    driver.emit(entryEvent(putEntry({ root: text('one') })));

    expect(() => driver.emit(skipped(5))).not.toThrow();
    expect(runtime.state()).toBe('resyncing');
    expect(runtime.diagnostics().snapshotRequestErrors).toBe(1);
    expect(JSON.stringify(runtime.diagnostics())).not.toContain(SECRET);

    expect(() => runtime.resync()).not.toThrow();
    expect(runtime.diagnostics().snapshotRequestErrors).toBe(2);

    driver.emit(snapshotAt(5));

    expect(runtime.state()).toBe('live');
  });
});

describe('a view with a component this version does not know', () => {
  const future = { type: 'stack', id: 's', children: [{ type: 'holo', alt: 'a hologram' }] };
  const degraded = {
    type: 'stack',
    id: 's',
    children: [{ type: 'text', content: 'a hologram' }],
  };
  // A table cell takes a core component only: nothing there could be degraded in place.
  const inACell = {
    type: 'table',
    id: 'cells',
    columns: [{ key: 'a', label: 'A' }],
    rows: [{ id: 'r1', cells: { a: { type: 'holo' } } }],
  };

  it('is kept from an entry and drawn degraded: the unknown type never reaches the UI', () => {
    const { runtime, emit } = answeringFeed(() => undefined);

    emit(entryEvent(putEntry({ key: 'new', root: future })));

    expect(runtime.view({ ...mainRef, key: 'new' })?.root).toEqual(degraded);
    expect(runtime.diagnostics()).toMatchObject({
      unknownComponents: 1,
      unknownComponentViews: 0,
      invalidEvents: 0,
    });
  });

  it('replaces the content of an existing view when its update holds one', () => {
    const { runtime, emit } = answeringFeed(() => undefined);

    emit(entryEvent(putEntry({ rev: 2, root: future })));

    expect(runtime.view(mainRef)).toMatchObject({ rev: 2, root: degraded });
    expect(runtime.diagnostics().unknownComponents).toBe(1);
  });

  it('is kept in a snapshot too, degraded, with the other views', () => {
    const { runtime, emit } = answeringFeed(() => undefined);

    emit(
      snapshotEvent({
        views: [
          snapshotView({ key: 'ok', root: text('ok') }),
          snapshotView({ key: 'new', root: future }),
          snapshotView({ key: 'bad', rev: 0, root: text('x') }),
        ],
      }),
    );

    expect(runtime.view({ ...mainRef, key: 'ok' })).toBeDefined();
    expect(runtime.view({ ...mainRef, key: 'new' })?.root).toEqual(degraded);
    expect(runtime.diagnostics()).toMatchObject({ unknownComponents: 1, invalidSnapshotViews: 1 });
  });

  it('is refused only where a core component must stand, and counted apart from damage', () => {
    const { runtime, emit } = answeringFeed(() => undefined);

    emit(entryEvent(putEntry({ key: 'new', root: inACell })));
    emit(entryEvent(putEntry({ rev: 2, root: inACell })));

    expect(runtime.view({ ...mainRef, key: 'new' })).toBeUndefined();
    expect(runtime.view(mainRef)).toMatchObject({ rev: 1, root: { content: 'one' } });
    expect(runtime.diagnostics()).toMatchObject({
      unknownComponentViews: 2,
      unknownComponents: 0,
      invalidEvents: 0,
    });

    emit(snapshotEvent({ views: [snapshotView({ key: 'new', root: inACell })] }));

    expect(runtime.diagnostics()).toMatchObject({
      unknownComponentViews: 3,
      invalidSnapshotViews: 0,
    });
  });
});
