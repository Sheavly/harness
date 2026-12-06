import { describe, expect, it, vi } from 'vitest';
import { entryEvent, patchEntry, putEntry } from '../../testing/view-entries.fake.js';
import { startFakeRuntime as start } from '../../testing/view-feed.fake.js';
import type { ViewFeedEvent } from '../runtime.types.js';

const SECRET = 'SECRET-xyz';
const mainRef = { key: 'main', owner: { by: 'extension', extension: 'build' } } as const;
const text = (content: string) => ({ id: 't', type: 'text', content });

describe('a listener that throws', () => {
  it('does not stop the others or the feed, and is counted without its message', () => {
    const { runtime, emit } = start();
    const first = vi.fn();
    const third = vi.fn();

    runtime.subscribeSurface({ surface: 'transcript', listener: first });
    runtime.subscribeSurface({
      surface: 'transcript',
      listener: () => {
        throw new Error(SECRET);
      },
    });
    runtime.subscribeSurface({ surface: 'transcript', listener: third });
    runtime.subscribeView({
      ref: mainRef,
      listener: () => {
        throw new Error(SECRET);
      },
    });

    expect(() => emit(entryEvent(putEntry({ root: text('x') })))).not.toThrow();

    expect(first).toHaveBeenCalledTimes(1);
    expect(third).toHaveBeenCalledTimes(1);
    expect(runtime.view(mainRef)).toMatchObject({ rev: 1 });
    expect(runtime.diagnostics().listenerErrors).toBe(2);
    expect(JSON.stringify(runtime.diagnostics())).not.toContain(SECRET);

    emit(entryEvent(putEntry({ rev: 2, root: text('y') })));

    expect(third).toHaveBeenCalledTimes(2);
  });
});

describe('an event that throws when read', () => {
  it('is counted and dropped, and the feed callback never throws', () => {
    const { runtime, emit } = start();
    const getter = {
      type: 'entry',
      get entry(): unknown {
        throw new Error(SECRET);
      },
    };
    const toJson = {
      type: 'entry',
      entry: {
        toJSON: () => {
          throw new Error(SECRET);
        },
      },
    };

    expect(() => emit(getter as ViewFeedEvent)).not.toThrow();
    expect(() => emit(toJson as ViewFeedEvent)).not.toThrow();
    expect(runtime.diagnostics().errors).toBe(2);
    expect(JSON.stringify(runtime.diagnostics())).not.toContain(SECRET);

    emit(entryEvent(putEntry({ root: text('still works') })));

    expect(runtime.view(mainRef)).toMatchObject({ root: { content: 'still works' } });
  });
});

describe('close inside a notification', () => {
  it('stops the rest of that round, for views, surfaces and the state', () => {
    const { runtime, emit, listening } = start();
    const later = vi.fn();

    runtime.subscribeView({ ref: mainRef, listener: () => runtime.close() });
    runtime.subscribeView({ ref: mainRef, listener: later });
    runtime.subscribeSurface({ surface: 'transcript', listener: later });
    emit(entryEvent(putEntry({ root: text('x') })));

    expect(later).not.toHaveBeenCalled();
    expect(listening()).toBe(0);
    expect(runtime.diagnostics().listenerErrors).toBe(0);
  });
});

describe('close inside a notification during a refusal', () => {
  it('does not ask the feed for the snapshot afterwards', () => {
    const { runtime, emit, snapshotRequests } = start();

    emit(entryEvent(putEntry({ root: text('x') })));
    runtime.subscribeState(() => runtime.close());
    emit(entryEvent(patchEntry({ rev: 5, position: 5, ops: [{ op: 'remove', id: 't' }] })));

    expect(runtime.state()).toBe('resyncing');
    expect(snapshotRequests()).toBe(0);
  });
});

describe('the same function subscribed twice under one key', () => {
  it('is two subscriptions, and each unsubscribe removes only its own', () => {
    const { runtime, emit } = start();
    const listener = vi.fn();
    const first = runtime.subscribeView({ ref: mainRef, listener });

    runtime.subscribeView({ ref: mainRef, listener });
    emit(entryEvent(putEntry({ root: text('x') })));

    expect(listener).toHaveBeenCalledTimes(2);

    first();
    first();
    emit(entryEvent(putEntry({ rev: 2, root: text('y') })));

    expect(listener).toHaveBeenCalledTimes(3);
  });
});

describe('a listener that re-enters the runtime', () => {
  it('sees the new state and may read, subscribe, unsubscribe and close', () => {
    const { runtime, emit } = start();
    const seen: unknown[] = [];
    const added = vi.fn();
    let stopAdded: () => void = () => undefined;

    runtime.subscribeView({
      ref: mainRef,
      listener: () => {
        seen.push(runtime.view(mainRef)?.rev, runtime.views('transcript').length);
        stopAdded = runtime.subscribeSurface({ surface: 'transcript', listener: added });
      },
    });
    emit(entryEvent(putEntry({ root: text('x') })));

    expect(seen).toEqual([1, 1]);
    expect(added).not.toHaveBeenCalled();

    emit(entryEvent(putEntry({ rev: 2, root: text('y') })));

    expect(added).toHaveBeenCalledTimes(1);

    stopAdded();
    runtime.subscribeView({ ref: mainRef, listener: () => runtime.close() });
    emit(entryEvent(putEntry({ rev: 3, root: text('z') })));

    expect(runtime.view(mainRef)).toMatchObject({ rev: 3 });
    expect(runtime.diagnostics().listenerErrors).toBe(0);
  });
});
