import { describe, expect, it, vi } from 'vitest';
import {
  ChannelFailedError,
  StreamEndedError,
  StreamLostError,
} from '@sheavly/client/errors/client.errors';
import { endedAs } from '@sheavly/client/testing/frames.fake';
import { createUiRuntime } from '@sheavly/ui-runtime/runtime/runtime.helper';
import type { UiRuntime } from '@sheavly/ui-runtime/runtime/runtime.types';
import { SCRIPTED_ID } from '../../testing/scripted-channels.fake.js';
import { scriptedViews } from '../../testing/scripted-views.fake.js';
import { viewFeedOf } from '../view-feed.helper.js';

/** Each view a runtime holds as `key@revision title`: the title is the first text of its stack. */
function titlesOf(runtime: UiRuntime): string[] {
  return runtime.views('transcript').map((view) => {
    const [first] = view.root.type === 'stack' ? view.root.children : [];
    const title = first?.type === 'text' && typeof first.content === 'string' ? first.content : '';

    return `${view.key}@${String(view.rev)} ${title}`;
  });
}

/** Waits until the runtime holds exactly these views. */
const holds = (params: { runtime: UiRuntime; views: string[] }) =>
  vi.waitFor(() => expect(titlesOf(params.runtime)).toEqual(params.views));

/** Lets what would happen without a reason to wait happen: a call that should not come. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

/** After the feed ended: a runtime made now is empty, no new watch is asked for, nothing more is told. */
async function expectLaterRuntimeQuiet(params: {
  runtimeOf: () => UiRuntime;
  told: () => unknown[];
  asked: () => number;
}) {
  const later = params.runtimeOf();

  await settle();
  expect(titlesOf(later)).toEqual([]);
  expect(params.asked()).toBe(1);
  expect(params.told()).toHaveLength(1);
}

/** A conversation whose views are followed through the feed, and a way to make a runtime of it. */
function following(params: Parameters<typeof scriptedViews>[0] = {}) {
  const world = scriptedViews(params);
  const onFailure = vi.fn();
  const feed = viewFeedOf({ client: world.client, id: SCRIPTED_ID, onFailure });
  const runtimeOf = () => createUiRuntime({ feed, capabilities: { components: [], surfaces: [] } });
  const asked = () => world.server.calls.filter(({ name }) => name === 'streamChannels').length;
  const told = () => onFailure.mock.calls.map(([error]: unknown[]) => error);

  return { ...world, onFailure, told, runtimeOf, asked };
}

describe('viewFeedOf', () => {
  it('fills a runtime from the snapshot and follows put, patch and removal', async () => {
    const { runtimeOf, put, patch, remove } = following();
    const runtime = runtimeOf();

    put({ key: 'build', rev: 1, content: 'one' });
    await holds({ runtime, views: ['build@1 one'] });
    patch({ key: 'build', rev: 2, content: 'two' });
    put({ key: 'other', rev: 1, content: 'x' });
    await holds({ runtime, views: ['build@2 two', 'other@1 x'] });
    remove('build');
    await holds({ runtime, views: ['other@1 x'] });
  });

  it('shares one watch among runtimes and fills a later one from the views as they stand', async () => {
    const { runtimeOf, put, patch, asked } = following();
    const first = runtimeOf();

    put({ key: 'build', rev: 1, content: 'one' });
    await holds({ runtime: first, views: ['build@1 one'] });

    const second = runtimeOf();

    await holds({ runtime: second, views: ['build@1 one'] });
    patch({ key: 'build', rev: 2, content: 'two' });
    await holds({ runtime: second, views: ['build@2 two'] });
    await holds({ runtime: first, views: ['build@2 two'] });
    // The second subscriber asked the running watch for the snapshot: one more connection, no
    // second watch.
    expect(asked()).toBe(2);
  });

  it('aborts the watch with the last runtime and starts a new one for the next', async () => {
    const { runtimeOf, put, viewsConnections, asked } = following();
    const first = runtimeOf();

    put({ key: 'build', rev: 1, content: 'one' });
    await holds({ runtime: first, views: ['build@1 one'] });
    first.close();
    await vi.waitFor(() => expect(viewsConnections()[0]?.aborted).toBe(true));

    await holds({ runtime: runtimeOf(), views: ['build@1 one'] });
    expect(asked()).toBe(2);
  });

  it('tells a channel that failed once, and keeps the views it had', async () => {
    const { runtimeOf, put, failed, told } = following();
    const runtime = runtimeOf();

    put({ key: 'build', rev: 1, content: 'one' });
    await holds({ runtime, views: ['build@1 one'] });
    failed();
    await vi.waitFor(() => expect(told()).toHaveLength(1));

    expect(told()[0]).toBeInstanceOf(ChannelFailedError);
    expect(titlesOf(runtime)).toEqual(['build@1 one']);
  });

  it('stays quiet after a failure: a later runtime starts no new watch and tells nothing', async () => {
    const { runtimeOf, failed, told, asked } = following();

    runtimeOf();
    await vi.waitFor(() => expect(asked()).toBe(1));
    failed();
    await vi.waitFor(() => expect(told()).toHaveLength(1));
    await expectLaterRuntimeQuiet({ runtimeOf, told, asked });
  });

  it('treats a channel that ended completed as the end of the feed: told once, no new watch', async () => {
    // A server ends the channel `completed` when its conversation closes with the channel whole.
    const { runtimeOf, put, viewsConnections, told, asked } = following();
    const runtime = runtimeOf();

    put({ key: 'build', rev: 1, content: 'one' });
    await holds({ runtime, views: ['build@1 one'] });
    // The server sends the end frame and closes the stream.
    viewsConnections()[0]?.push(endedAs({ name: 'views', reason: 'completed' }));
    viewsConnections()[0]?.end();
    await vi.waitFor(() => expect(told()).toHaveLength(1));

    expect(told()[0]).toBeInstanceOf(StreamEndedError);
    expect(titlesOf(runtime)).toEqual(['build@1 one']);
    await expectLaterRuntimeQuiet({ runtimeOf, told, asked });
  });

  it('tells a stream that dropped and could not be resumed', async () => {
    let refusing = false;
    const { runtimeOf, viewsConnections, told } = following({
      refuse: () => (refusing ? { status: 503, code: 'busy' } : undefined),
    });

    runtimeOf();
    await vi.waitFor(() => expect(viewsConnections()).toHaveLength(1));
    refusing = true;
    viewsConnections()[0]?.push(new TypeError('terminated'));
    await vi.waitFor(() => expect(told()).toHaveLength(1));

    expect(told()[0]).toBeInstanceOf(StreamLostError);
  });

  it('tells a server that refuses the watch, once', async () => {
    const { runtimeOf, told, asked } = following({
      refuse: () => ({ status: 503, code: 'busy' }),
    });

    runtimeOf();
    await vi.waitFor(() => expect(told()).toHaveLength(1));
    runtimeOf();
    await settle();

    expect(told()).toHaveLength(1);
    expect(asked()).toBe(1);
  });

  it('is empty and quiet, and asks once, when the server has no views channel', async () => {
    const { runtimeOf, told, asked } = following({
      refuse: () => ({ status: 404, code: 'not_found' }),
    });
    const earlier = runtimeOf();

    await vi.waitFor(() => expect(asked()).toBe(1));
    earlier.close();
    runtimeOf();
    await settle();

    expect(titlesOf(earlier)).toEqual([]);
    expect(told()).toEqual([]);
    expect(asked()).toBe(1);
  });

  it('is no failure to leave, and nothing is told after it', async () => {
    const { runtimeOf, put, failed, told, viewsConnections } = following();
    const runtime = runtimeOf();

    put({ key: 'build', rev: 1, content: 'one' });
    await holds({ runtime, views: ['build@1 one'] });
    runtime.close();
    await vi.waitFor(() => expect(viewsConnections()[0]?.aborted).toBe(true));
    failed();
    await settle();

    expect(told()).toEqual([]);
  });
});
