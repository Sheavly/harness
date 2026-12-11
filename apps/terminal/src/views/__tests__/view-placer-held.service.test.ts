import { describe, expect, it } from 'vitest';
import { createUiRuntime } from '@sheavly/ui-runtime/runtime/runtime.helper';
import { entryEvent, putEntry, removedEntry } from '@sheavly/ui-runtime/testing/view-entries.fake';
import { fakeViewFeed } from '@sheavly/ui-runtime/testing/view-feed.fake';
import { VIEW_IDLE_MS } from '../view-placer.constants.js';
import { ViewPlacer } from '../view-placer.service.js';

/** A runtime over a fake feed with a placer on a clock the test moves, and the keys the test holds. */
function world() {
  const driver = fakeViewFeed();
  const runtime = createUiRuntime({
    feed: driver.feed,
    capabilities: { components: [], surfaces: [] },
  });
  let clock = 1_000;
  const held = new Set<string>();
  const placer = new ViewPlacer({ now: () => clock, held: (view) => held.has(view.key) });
  const written: string[] = [];
  const observe = () =>
    written.push(...placer.observe(runtime.views('transcript')).map(({ view }) => view.key));
  let position = 0;

  runtime.subscribeSurface({ surface: 'transcript', listener: observe });

  return {
    placer,
    written,
    held,
    advance: (ms: number) => {
      clock += ms;
    },
    put: (key: string, rev = 1) => {
      position += 1;
      driver.emit(
        entryEvent(
          putEntry({
            root: { type: 'text', id: 't', content: key },
            key,
            rev,
            position,
            order: position,
          }),
        ),
      );
    },
    remove: (key: string) => driver.emit(entryEvent(removedEntry({ key }))),
    tick: () => written.push(...placer.tick().map(({ view }) => view.key)),
    endRun: () => written.push(...placer.commitLive().map(({ view }) => view.key)),
  };
}

describe('a held view in the placer', () => {
  it('is never idle while it is held, however long it is quiet, and is not waited for', () => {
    const w = world();

    w.held.add('log');
    w.put('log');
    w.advance(VIEW_IDLE_MS * 10);
    w.tick();

    expect(w.written).toEqual([]);
    expect(w.placer.live().map(({ view }) => view.key)).toEqual(['log']);
    expect(w.placer.nextIdleIn()).toBeUndefined();
  });

  it('counts its quiet from when it stops being held, not from when it last changed', () => {
    const w = world();

    w.held.add('log');
    w.put('log');
    w.advance(VIEW_IDLE_MS * 10);
    w.placer.refreshHolds();
    w.held.delete('log');
    w.placer.refreshHolds();

    expect(w.placer.nextIdleIn()).toBe(VIEW_IDLE_MS);
    w.advance(VIEW_IDLE_MS - 1);
    w.tick();
    expect(w.written).toEqual([]);
    w.advance(1);
    w.tick();
    expect(w.written).toEqual(['log']);
  });

  it('does not keep a quiet view back that is not held, when another one is', () => {
    const w = world();

    w.held.add('log');
    w.put('log');
    w.put('note');
    w.advance(VIEW_IDLE_MS);
    w.tick();

    expect(w.written).toEqual(['note']);
    expect(w.placer.live().map(({ view }) => view.key)).toEqual(['log']);
  });

  it('is written when it is removed and when the run ends, held or not', () => {
    const w = world();

    w.held.add('gone');
    w.held.add('kept');
    w.put('gone');
    w.put('kept');
    w.remove('gone');
    expect(w.written).toEqual(['gone']);
    w.endRun();
    expect(w.written).toEqual(['gone', 'kept']);
  });

  it('is idle as any other view once it is not held', () => {
    const w = world();

    w.put('log');
    w.advance(VIEW_IDLE_MS);
    w.tick();
    expect(w.written).toEqual(['log']);
  });
});
