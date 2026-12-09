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

const text = (content: string) => ({ type: 'text', id: 't', content });
const ref = { owner: { by: 'extension', extension: 'build' }, key: 'main' } as const;

function start() {
  const driver = fakeViewFeed();
  const runtime = createUiRuntime({
    feed: driver.feed,
    capabilities: { components: [], surfaces: [] },
  });

  return { ...driver, runtime };
}

describe('the header a resolved view carries', () => {
  it('has neither anchor nor ttl when the view has none', () => {
    const { runtime, emit } = start();

    emit(entryEvent(putEntry({ root: text('a') })));

    const view = runtime.view(ref);

    expect(view).toBeDefined();
    expect(view).not.toHaveProperty('anchor');
    expect(view).not.toHaveProperty('ttl');
  });

  it('carries the anchor of a put', () => {
    const { runtime, emit } = start();

    emit(entryEvent(putEntry({ root: text('a'), extra: { anchor: { node: 'a3' } } })));

    expect(runtime.view(ref)).toMatchObject({ anchor: { node: 'a3' } });
    expect(runtime.view(ref)).not.toHaveProperty('ttl');
  });

  it('carries the ttl of a notification, still placed in the transcript when none is announced', () => {
    const { runtime, emit } = start();

    emit(
      entryEvent(
        putEntry({
          root: text('a'),
          surface: 'notification',
          extra: { title: 'Done', ttl: 5_000 },
        }),
      ),
    );

    expect(runtime.views('transcript')[0]).toMatchObject({
      ttl: 5_000,
      declaredSurface: 'notification',
    });
    expect(runtime.view(ref)).not.toHaveProperty('anchor');
  });

  it('carries both, and keeps them through a patch', () => {
    const { runtime, emit } = start();

    emit(
      entryEvent(
        putEntry({
          root: text('a'),
          surface: 'notification',
          extra: { title: 'Done', ttl: 2_000, anchor: { node: 'a1' } },
        }),
      ),
    );
    emit(entryEvent(patchEntry({ rev: 2, ops: [{ op: 'replace', id: 't', with: text('b') }] })));

    expect(runtime.view(ref)).toMatchObject({
      rev: 2,
      root: { content: 'b' },
      ttl: 2_000,
      anchor: { node: 'a1' },
    });
  });

  it('carries them from a snapshot too', () => {
    const { runtime, emit } = start();

    emit(
      snapshotEvent({
        views: [snapshotView({ root: text('a'), extra: { anchor: { node: 'a2' } } })],
      }),
    );

    expect(runtime.view(ref)).toMatchObject({ anchor: { node: 'a2' } });
  });

  it('keeps the identity of a view a snapshot repeats, and of a view an unrelated put touches', () => {
    const { runtime, emit } = start();
    const view = (extra: Record<string, unknown>) => snapshotView({ root: text('a'), extra });
    const listener = vi.fn();

    emit(snapshotEvent({ views: [view({ anchor: { node: 'a2' } })] }));

    const held = runtime.view(ref);

    runtime.subscribeView({ ref, listener });
    emit(snapshotEvent({ views: [view({ anchor: { node: 'a2' } })], position: 2 }));

    expect(runtime.view(ref)).toBe(held);
    expect(listener).not.toHaveBeenCalled();

    emit(snapshotEvent({ views: [view({ anchor: { node: 'a9' } })], position: 3 }));

    expect(runtime.view(ref)).not.toBe(held);
    expect(runtime.view(ref)).toMatchObject({ anchor: { node: 'a9' } });
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
