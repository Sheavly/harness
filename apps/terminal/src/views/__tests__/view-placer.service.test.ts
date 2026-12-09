import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAX_VIEWS_PER_CONVERSATION } from '@sheavly/protocol/views/views.constants';
import { createUiRuntime } from '@sheavly/ui-runtime/runtime/runtime.helper';
import type { ResolvedView } from '@sheavly/ui-runtime/runtime/runtime.types';
import {
  entryEvent,
  patchEntry,
  putEntry,
  removedEntry,
  snapshotEvent,
  snapshotView,
} from '@sheavly/ui-runtime/testing/view-entries.fake';
import { fakeViewFeed } from '@sheavly/ui-runtime/testing/view-feed.fake';
import type { ViewFeedEvent } from '@sheavly/ui-runtime/runtime/runtime.types';
import { VIEW_IDLE_MS } from '../view-placer.constants.js';
import { ViewPlacer } from '../view-placer.service.js';
import type { PlacedView } from '../view-placer.types.js';

const text = (content: string) => ({ type: 'text', id: 't', content });

/** A runtime that only resolves: a wire component becomes the typed one a resolved view holds. */
const unbranded = createUiRuntime({
  feed: fakeViewFeed().feed,
  capabilities: { components: [], surfaces: [] },
});

/** What a placed view says in a test: its key, revision and text, and how many times it changed. */
const said = ({ view, updates }: PlacedView) => {
  const content =
    view.root.type === 'text' && typeof view.root.content === 'string' ? view.root.content : '';

  return `${view.key}@${String(view.rev)} ${content} (${String(updates)})`;
};

afterEach(() => {
  vi.restoreAllMocks();
});

/**
 * A runtime over a fake feed with a placer on its transcript surface, on a clock the test moves:
 * `committed` collects what the placer says to write, as the screen would be told.
 */
function world(params: { initial?: ViewFeedEvent[] } = {}) {
  const driver = fakeViewFeed(params.initial ? { deliverOnSubscribe: params.initial } : {});
  const runtime = createUiRuntime({
    feed: driver.feed,
    capabilities: { components: [], surfaces: [] },
  });
  let clock = 1_000;
  const placer = new ViewPlacer({ now: () => clock });
  const committed: string[] = [];
  const write = (placed: PlacedView[]) => committed.push(...placed.map(said));
  const observe = () => write(placer.observe(runtime.views('transcript')));

  runtime.subscribeSurface({ surface: 'transcript', listener: observe });
  observe();

  let position = params.initial ? 100 : 0;
  const next = () => (position += 1);

  return {
    runtime,
    placer,
    committed,
    advance: (ms: number) => {
      clock += ms;
    },
    tick: () => write(placer.tick()),
    endRun: () => write(placer.commitLive()),
    put: (content: string, key = 'main', rev = 1) =>
      driver.emit(
        entryEvent(putEntry({ root: text(content), key, rev, position: next(), order: next() })),
      ),
    patch: (content: string, rev: number, key = 'main') =>
      driver.emit(
        entryEvent(
          patchEntry({
            key,
            rev,
            position: next(),
            ops: [{ op: 'replace', id: 't', with: text(content) }],
          }),
        ),
      ),
    remove: (key = 'main') => driver.emit(entryEvent(removedEntry({ key, position: next() }))),
    emit: driver.emit,
    live: () => placer.live().map(said),
  };
}

/** A view as the runtime resolves it, for the cases that need more of them than a feed is worth. */
function resolved(params: { key: string; rev: number; placedAt?: number }): ResolvedView {
  return {
    owner: { by: 'extension', extension: 'build' },
    key: params.key,
    surface: 'transcript',
    declaredSurface: 'transcript',
    rev: params.rev,
    placedAt: params.placedAt ?? 1,
    root: unbranded.resolve(text('x')),
  };
}

describe('ViewPlacer: what is live', () => {
  it('shows a view that is put as live, and writes nothing', () => {
    const w = world();

    w.put('one');

    expect(w.live()).toEqual(['main@1 one (0)']);
    expect(w.committed).toEqual([]);
  });

  it('shows the latest state and counts each change', () => {
    const w = world();

    w.put('one');
    w.patch('two', 2);
    w.patch('three', 3);

    expect(w.live()).toEqual(['main@3 three (2)']);
    expect(w.committed).toEqual([]);
  });

  it('keeps the same array while nothing changes, and for views the runtime hands again', () => {
    const w = world();

    w.put('one');

    const before = w.placer.live();

    w.placer.observe(w.runtime.views('transcript'));
    w.placer.observe([...w.runtime.views('transcript')]);

    expect(w.placer.live()).toBe(before);

    w.patch('two', 2);

    expect(w.placer.live()).not.toBe(before);
  });

  it('shows several views in the runtime’s order', () => {
    const w = world();

    w.put('b', 'second');
    w.put('a', 'first');

    // Placed in the order they were first put, which is the order the runtime gives.
    expect(w.live()).toEqual(['second@1 b (0)', 'first@1 a (0)']);
  });
});

describe('ViewPlacer: a removal', () => {
  it('writes the last state of the view, once, and it is no longer live', () => {
    const w = world();

    w.put('one');
    w.patch('two', 2);
    w.remove();

    expect(w.committed).toEqual(['main@2 two (1)']);
    expect(w.live()).toEqual([]);
  });

  it('writes the same for a view whatever clock or run end there was: the channel alone decides', () => {
    const quick = world();
    const slow = world();

    for (const w of [quick, slow]) {
      w.put('one');
      w.patch('two', 2);
    }

    slow.advance(VIEW_IDLE_MS - 1);
    quick.remove();
    slow.remove();

    expect(slow.committed).toEqual(quick.committed);
    expect(quick.committed).toEqual(['main@2 two (1)']);
  });

  it('writes nothing for a view already written at its revision', () => {
    const w = world();

    w.put('one');
    w.advance(VIEW_IDLE_MS);
    w.tick();
    w.remove();

    expect(w.committed).toEqual(['main@1 one (0)']);
  });

  it('writes a view put again after a removal as another view, and again at its removal', () => {
    const w = world();

    w.put('one');
    w.remove();
    w.put('again');
    w.remove();

    expect(w.committed).toEqual(['main@1 one (0)', 'main@1 again (0)']);
  });

  it('writes a view a snapshot leaves out, and shows one it adds', () => {
    const w = world();

    w.put('one', 'old');
    w.emit(
      snapshotEvent({
        position: 500,
        views: [snapshotView({ root: text('new'), key: 'fresh', placedAt: 20 })],
      }),
    );

    expect(w.committed).toEqual(['old@1 one (0)']);
    expect(w.live()).toEqual(['fresh@1 new (0)']);
  });
});

describe('ViewPlacer: idle', () => {
  it('writes a view that has not changed for the idle time, once', () => {
    const w = world();

    w.put('one');
    w.advance(VIEW_IDLE_MS - 1);
    w.tick();

    expect(w.committed).toEqual([]);

    w.advance(1);
    w.tick();
    w.tick();

    expect(w.committed).toEqual(['main@1 one (0)']);
    expect(w.live()).toEqual([]);
  });

  it('starts the idle time again at each change', () => {
    const w = world();

    w.put('one');
    w.advance(5_000);
    w.patch('two', 2);
    w.advance(VIEW_IDLE_MS - 1);
    w.tick();

    expect(w.committed).toEqual([]);

    w.advance(1);
    w.tick();

    expect(w.committed).toEqual(['main@2 two (1)']);
  });

  it('says how long until the first live view is idle, and nothing without one', () => {
    const w = world();

    expect(w.placer.nextIdleIn()).toBeUndefined();

    w.put('one');
    w.advance(4_000);
    w.put('two', 'later');

    expect(w.placer.nextIdleIn()).toBe(VIEW_IDLE_MS - 4_000);

    w.advance(VIEW_IDLE_MS);

    expect(w.placer.nextIdleIn()).toBe(0);

    w.tick();

    expect(w.placer.nextIdleIn()).toBeUndefined();
  });

  it('takes the idle time from its options, and reads no clock but the one it is given', () => {
    vi.spyOn(Date, 'now').mockImplementation(() => {
      throw new Error('Date.now was read');
    });
    vi.spyOn(performance, 'now').mockImplementation(() => {
      throw new Error('performance.now was read');
    });

    let clock = 0;
    const placer = new ViewPlacer({ now: () => clock, idleMs: 50 });

    placer.observe([resolved({ key: 'a', rev: 1 })]);
    clock = 50;

    expect(placer.tick().map(said)).toEqual(['a@1 x (0)']);
  });
});

describe('ViewPlacer: the end of a run', () => {
  it('writes every live view, once', () => {
    const w = world();

    w.put('one', 'a');
    w.put('two', 'b');
    w.endRun();
    w.endRun();

    expect(w.committed).toHaveLength(2);
    expect(w.live()).toEqual([]);
  });

  it('writes a view again when it changed after being written, and not otherwise', () => {
    const w = world();

    w.put('one');
    w.endRun();
    w.endRun();
    w.patch('two', 2);

    expect(w.live()).toEqual(['main@2 two (1)']);

    w.endRun();

    expect(w.committed).toEqual(['main@1 one (0)', 'main@2 two (1)']);
  });
});

describe('ViewPlacer: a view that changes after it was written', () => {
  it('is live again, counts its changes from the last write, and is written again at its removal', () => {
    const w = world();

    w.put('one');
    w.patch('two', 2);
    w.advance(VIEW_IDLE_MS);
    w.tick();
    w.patch('three', 3);
    w.patch('four', 4);

    expect(w.live()).toEqual(['main@4 four (2)']);

    w.remove();

    expect(w.committed).toEqual(['main@2 two (1)', 'main@4 four (2)']);
  });

  it('is written again after another idle time, never twice for one revision', () => {
    const w = world();

    w.put('one');
    w.advance(VIEW_IDLE_MS);
    w.tick();
    w.patch('two', 2);
    w.advance(VIEW_IDLE_MS);
    w.tick();
    w.tick();
    w.endRun();
    w.remove();

    expect(w.committed).toEqual(['main@1 one (0)', 'main@2 two (1)']);
  });
});

describe('ViewPlacer: two terminals on one conversation', () => {
  it('show the same views at every step, and write the same for a removal, whenever one attached', () => {
    const early = world();

    early.put('one');
    early.patch('two', 2);

    // The second attaches now, from a snapshot of the views as they stand.
    const late = world({
      initial: [
        snapshotEvent({
          position: 100,
          views: [snapshotView({ root: text('two'), key: 'main', rev: 2, placedAt: 10 })],
        }),
      ],
    });

    expect(late.live()).toEqual(['main@2 two (0)']);

    // Both read the channel after it: the late one's positions start after its snapshot's.
    early.patch('three', 3);
    late.patch('three', 3);

    expect(late.live()[0]).toContain('main@3 three');
    expect(early.live()[0]).toContain('main@3 three');

    early.remove();
    late.remove();

    expect(late.committed.map((line) => line.replace(/ \(\d+\)$/, ''))).toEqual(
      early.committed.map((line) => line.replace(/ \(\d+\)$/, '')),
    );
    expect(late.live()).toEqual(early.live());
  });
});

describe('ViewPlacer: hostile input', () => {
  it('holds no more views than the runtime hands it, which refuses more than its cap', () => {
    const many = Array.from({ length: 1_000 }, (_unused, index) =>
      snapshotView({ root: text('x'), key: `view-${String(index)}`, placedAt: index + 1 }),
    );
    const { placer, runtime } = world({ initial: [snapshotEvent({ views: many })] });

    expect(runtime.views('transcript').length).toBe(MAX_VIEWS_PER_CONVERSATION);
    expect(placer.live()).toHaveLength(MAX_VIEWS_PER_CONVERSATION);
    expect(placer.commitLive()).toHaveLength(MAX_VIEWS_PER_CONVERSATION);
  });

  it('counts ten thousand updates of one view without keeping more than the view', () => {
    const placer = new ViewPlacer({ now: () => 0 });

    for (let rev = 1; rev <= 10_000; rev += 1) placer.observe([resolved({ key: 'a', rev })]);

    expect(placer.live()).toHaveLength(1);
    expect(placer.live()[0]?.updates).toBe(9_999);
    expect(placer.commitLive().map(said)).toEqual(['a@10000 x (9999)']);
  });

  it('keeps going over ten thousand puts and removals of one key', () => {
    const placer = new ViewPlacer({ now: () => 0 });
    let written = 0;

    for (let index = 1; index <= 10_000; index += 1) {
      written += placer.observe([resolved({ key: 'a', rev: 1, placedAt: index })]).length;
    }

    written += placer.observe([]).length;

    expect(written).toBe(10_000);
    expect(placer.live()).toEqual([]);
  });
});
