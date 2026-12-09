import { describe, expect, it, vi } from 'vitest';
import { AnswerError, RefusedError } from '@sheavly/client/errors/client.errors';
import type { ViewsFrameEvent } from '@sheavly/client/views/views.types';
import type { ViewsWatch, ViewsWatcher } from '../client.types.js';
import { viewFeedOf } from '../views-feed.helper.js';

const NOT_FOUND = new RefusedError({ status: 404, code: 'not_found', message: 'no views' });
const FRAME = { type: 'entry', entry: { n: 1 } } as unknown as ViewsFrameEvent;

/** A watcher a test settles by hand: each call is one watch, and its signal, frames and end are the test's. */
function manualWatcher() {
  const watches: {
    signal: AbortSignal;
    onFrame: (event: ViewsFrameEvent) => void;
    resolve: (watch: ViewsWatch) => void;
    reject: (error: unknown) => void;
  }[] = [];
  const watch: ViewsWatcher = ({ onFrame, signal }) =>
    new Promise<ViewsWatch>((resolve, reject) => {
      watches.push({ signal, onFrame, resolve, reject });
    });

  return { watch, watches };
}

/** A watch that ends when the test says: `end(error)` rejects `ended`, `resync` is a spy. */
function endingWatch() {
  let end: (error: unknown) => void = () => undefined;
  const resync = vi.fn();
  const ended = new Promise<void>((_resolve, reject) => {
    end = reject;
  });

  return { watch: { ended, resync } satisfies ViewsWatch, end, resync };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function start() {
  const { watch, watches } = manualWatcher();
  const onFailure = vi.fn();
  const onUnsupported = vi.fn();
  const feed = viewFeedOf({ watch, onFailure, onUnsupported });

  return { feed, watches, onFailure, onUnsupported };
}

describe('viewFeedOf', () => {
  it('starts one watch for the first subscriber and gives every subscriber each frame', () => {
    const { feed, watches } = start();
    const first = vi.fn();
    const second = vi.fn();

    feed.subscribe(first);
    feed.subscribe(second);
    watches[0]?.onFrame(FRAME);

    expect(watches).toHaveLength(1);
    expect(first).toHaveBeenCalledWith(FRAME);
    expect(second).toHaveBeenCalledWith(FRAME);
  });

  it('gives the same function subscribed twice two subscriptions, each stopped on its own', () => {
    const { feed, watches } = start();
    const listener = vi.fn();
    const stopFirst = feed.subscribe(listener);

    feed.subscribe(listener);
    stopFirst();
    watches[0]?.onFrame(FRAME);

    expect(listener).toHaveBeenCalledTimes(1);
    expect(watches[0]?.signal.aborted).toBe(false);
  });

  it('aborts the watch with the last subscriber and starts a new one for the next', () => {
    const { feed, watches } = start();
    const stop = feed.subscribe(vi.fn());

    stop();

    expect(watches[0]?.signal.aborted).toBe(true);

    feed.subscribe(vi.fn());

    expect(watches).toHaveLength(2);
    expect(watches[1]?.signal.aborted).toBe(false);
  });

  it('does not end a later watch when an old stop is called again', () => {
    const { feed, watches } = start();
    const stop = feed.subscribe(vi.fn());

    stop();
    feed.subscribe(vi.fn());
    stop();

    expect(watches[1]?.signal.aborted).toBe(false);
  });

  it('asks a running watch for the snapshot when another subscriber joins, and on request', async () => {
    const { feed, watches } = start();
    const running = endingWatch();

    feed.subscribe(vi.fn());
    watches[0]?.resolve(running.watch);
    await settle();
    feed.subscribe(vi.fn());
    feed.requestSnapshot();

    expect(running.resync).toHaveBeenCalledTimes(2);
  });

  it('replays a snapshot request made before the watch resolved, once it does', async () => {
    const { feed, watches } = start();
    const running = endingWatch();

    feed.subscribe(vi.fn());
    feed.requestSnapshot();
    feed.requestSnapshot();

    expect(running.resync).not.toHaveBeenCalled();

    watches[0]?.resolve(running.watch);
    await settle();

    expect(running.resync).toHaveBeenCalledTimes(1);
  });

  it('is quiet and empty for a backend with no views channel, and does not ask again', async () => {
    const { feed, watches, onFailure, onUnsupported } = start();
    const listener = vi.fn();

    feed.subscribe(listener);
    watches[0]?.reject(NOT_FOUND);
    await settle();
    feed.subscribe(listener);
    feed.requestSnapshot();

    expect(onFailure).not.toHaveBeenCalled();
    expect(onUnsupported).toHaveBeenCalledTimes(1);
    expect(listener).not.toHaveBeenCalled();
    expect(watches).toHaveLength(1);
  });

  it('reports any other failure to start, once', async () => {
    const { feed, watches, onFailure } = start();
    const refused = new RefusedError({ status: 500, code: 'internal', message: 'boom' });

    feed.subscribe(vi.fn());
    watches[0]?.reject(refused);
    await settle();

    expect(onFailure).toHaveBeenCalledExactlyOnceWith(refused);
  });

  it('reports a resync budget that ran out as a failure, not a swallowed end', async () => {
    const { feed, watches, onFailure } = start();
    const running = endingWatch();
    const over = new AnswerError({ route: 'streamChannels', cause: 'parted 6 times' });

    feed.subscribe(vi.fn());
    watches[0]?.resolve(running.watch);
    await settle();
    running.end(over);
    await settle();

    expect(onFailure).toHaveBeenCalledExactlyOnceWith(over);
  });

  it('delivers nothing after a failure, and a later subscriber neither starts a watch nor tells it again', async () => {
    const { feed, watches, onFailure } = start();
    const running = endingWatch();
    const listener = vi.fn();

    feed.subscribe(listener);
    watches[0]?.resolve(running.watch);
    await settle();
    running.end(new Error('lost'));
    await settle();
    watches[0]?.onFrame(FRAME);

    expect(listener).not.toHaveBeenCalled();

    feed.subscribe(vi.fn());
    feed.requestSnapshot();
    await settle();

    expect(watches).toHaveLength(1);
    expect(running.resync).not.toHaveBeenCalled();
    expect(onFailure).toHaveBeenCalledTimes(1);
  });

  it('tells a failure to start once, however many times it is subscribed to after', async () => {
    const { feed, watches, onFailure } = start();

    feed.subscribe(vi.fn());
    watches[0]?.reject(new Error('boom'));
    await settle();
    feed.subscribe(vi.fn())();
    feed.subscribe(vi.fn());
    await settle();

    expect(watches).toHaveLength(1);
    expect(onFailure).toHaveBeenCalledTimes(1);
  });

  it('does not leave an unhandled rejection when a watch that was dropped while it started ends in failure', async () => {
    const unhandled: unknown[] = [];
    const record = (reason: unknown) => unhandled.push(reason);
    const { feed, watches, onFailure } = start();
    const running = endingWatch();

    process.on('unhandledRejection', record);

    try {
      feed.subscribe(vi.fn())();
      watches[0]?.resolve(running.watch);
      await settle();
      running.end(new Error('ended after it was dropped'));
      await settle();
      await settle();
    } finally {
      process.off('unhandledRejection', record);
    }

    expect(unhandled).toEqual([]);
    expect(onFailure).not.toHaveBeenCalled();
  });

  it('does not call leaving a failure, and ignores what a stopped watch still does', async () => {
    const { feed, watches, onFailure } = start();
    const running = endingWatch();
    const listener = vi.fn();
    const stop = feed.subscribe(listener);

    watches[0]?.resolve(running.watch);
    await settle();
    stop();
    running.end(new Error('aborted'));
    watches[0]?.onFrame(FRAME);
    await settle();

    expect(onFailure).not.toHaveBeenCalled();
    expect(listener).not.toHaveBeenCalled();
  });

  it('does not ask a watch that was stopped before it resolved, and tells no failure for it', async () => {
    const { feed, watches, onFailure } = start();
    const running = endingWatch();

    feed.subscribe(vi.fn())();
    feed.requestSnapshot();
    watches[0]?.reject(new Error('aborted'));
    await settle();

    expect(onFailure).not.toHaveBeenCalled();
    expect(running.resync).not.toHaveBeenCalled();
  });
});
