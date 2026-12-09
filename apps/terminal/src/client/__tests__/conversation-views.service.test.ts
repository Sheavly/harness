import { describe, expect, it, vi } from 'vitest';
import { createUiRuntime } from '@sheavly/ui-runtime/runtime/runtime.helper';
import type { UiRuntime } from '@sheavly/ui-runtime/runtime/runtime.types';
import { ChannelFailedError } from '@sheavly/client/errors/client.errors';
import { openOnFake } from '../../testing/remote-conversation.fake.js';
import { until } from '../../testing/tree-feed.fake.js';
import { viewsFeed } from '../../testing/views-feed.fake.js';
import { viewFeedOf } from '../views-feed.helper.js';

/** The views a runtime holds, as a test reads them: key, revision and the title's text. */
const summary = (runtime: UiRuntime) =>
  runtime.views('transcript').map(({ key, rev, root }) => {
    const text = root.type === 'stack' ? root.children[0] : undefined;

    const content = text?.type === 'text' && typeof text.content === 'string' ? text.content : '';

    return `${key}@${String(rev)} ${content}`;
  });

/** A conversation whose views are followed through the feed; `noViews` is a backend with no views channel. */
async function following(params: { views?: ReturnType<typeof viewsFeed>; noViews?: true } = {}) {
  const views = params.views ?? viewsFeed();
  const opened = await openOnFake({ views: params.noViews ? null : views });
  const onFailure = vi.fn();
  const onUnsupported = vi.fn();
  const feed = viewFeedOf({
    watch: (watching) => opened.conversation.watchViews(watching),
    onFailure,
    onUnsupported,
  });
  const runtimeOf = () => createUiRuntime({ feed, capabilities: { components: [], surfaces: [] } });

  return { ...opened, views, feed, onFailure, onUnsupported, runtimeOf };
}

const streams = (server: { calls: readonly { name: string }[] }) =>
  server.calls.filter(({ name }) => name === 'streamChannels').length;

describe('RemoteConversation.watchViews through the views feed', () => {
  it('fills the runtime from the snapshot, then follows put, patch and removal', async () => {
    const views = viewsFeed();

    views.put({ key: 'build', content: 'one' });

    const { runtimeOf } = await following({ views });
    const runtime = runtimeOf();

    await until(() => summary(runtime).length === 1);
    expect(summary(runtime)).toEqual(['build@1 one']);

    views.patch({ key: 'build', content: 'two' });
    views.put({ key: 'other', content: 'x' });
    await until(() => summary(runtime).length === 2);
    expect(summary(runtime)).toEqual(['build@2 two', 'other@1 x']);

    views.remove('build');
    await until(() => summary(runtime).length === 1);
    expect(summary(runtime)).toEqual(['other@1 x']);
  });

  it('is empty and quiet when the backend has no views channel, and asks once', async () => {
    const { runtimeOf, onFailure, onUnsupported, server } = await following({ noViews: true });
    const runtime = runtimeOf();

    await until(() => onUnsupported.mock.calls.length > 0);
    runtime.close();
    runtimeOf();
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(runtime.views('transcript')).toEqual([]);
    expect(onFailure).not.toHaveBeenCalled();
    expect(onUnsupported).toHaveBeenCalledTimes(1);
    expect(streams(server)).toBe(1);
  });

  it('reports a channel that failed, once, and keeps the views it had', async () => {
    const { runtimeOf, onFailure, views } = await following();

    views.put({ key: 'build', content: 'one' });

    const runtime = runtimeOf();

    await until(() => summary(runtime).length === 1);
    views.failed();
    await until(() => onFailure.mock.calls.length > 0);

    expect(onFailure).toHaveBeenCalledTimes(1);
    expect(onFailure.mock.calls[0]?.[0]).toBeInstanceOf(ChannelFailedError);
    expect(summary(runtime)).toEqual(['build@1 one']);
  });

  it('reports a connection that dropped and could not be resumed', async () => {
    const { runtimeOf, onFailure, views, server } = await following();

    runtimeOf();
    await until(() => streams(server) === 1);
    views.drop();
    await until(() => onFailure.mock.calls.length > 0);

    expect(onFailure).toHaveBeenCalledTimes(1);
  });

  it('is not a failure to leave, and the watch is aborted', async () => {
    const { runtimeOf, onFailure, views } = await following();
    const runtime = runtimeOf();

    views.put({ key: 'build', content: 'one' });
    await until(() => summary(runtime).length === 1);
    runtime.close();
    views.failed();
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(onFailure).not.toHaveBeenCalled();
  });

  it('fills a second runtime made while the first lives, and both follow on', async () => {
    const { runtimeOf, views } = await following();
    const first = runtimeOf();

    views.put({ key: 'build', content: 'one' });
    await until(() => summary(first).length === 1);

    const second = runtimeOf();

    await until(() => summary(second).length === 1);
    views.patch({ key: 'build', content: 'two' });
    await until(() => summary(first)[0] === 'build@2 two' && summary(second)[0] === 'build@2 two');

    expect(summary(second)).toEqual(summary(first));
    expect(summary(first)).toEqual(['build@2 two']);
  });

  it('fills a runtime made after every earlier one closed, from a new watch', async () => {
    const { runtimeOf, views, server } = await following();
    const first = runtimeOf();

    views.put({ key: 'build', content: 'one' });
    await until(() => summary(first).length === 1);
    first.close();

    const second = runtimeOf();

    await until(() => summary(second).length === 1);

    expect(summary(second)).toEqual(['build@1 one']);
    expect(streams(server)).toBe(2);
  });
});
