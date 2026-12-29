import { describe, expect, it } from 'vitest';
import { viewsSnapshotSchema } from '@sheavly/protocol/views/views-channel.validator';
import type { UiCapabilities } from '@sheavly/ui-runtime/catalogue/catalogue.types';
import { createUiRuntime } from '@sheavly/ui-runtime/runtime/runtime.helper';
import type { ViewFeedEvent } from '@sheavly/ui-runtime/runtime/runtime.types';
import { messageItem } from '@sheavly/ui-runtime/testing/presenter-items.fake';
import { presentMessage } from '@sheavly/ui-runtime/presenters/present-message.utils';
import { channelViewsFrames } from '../../testing/channel-views.fake.js';
import { uuidOf } from '../../testing/transcript-events.fake.js';
import { MergedViewFeed } from '../merged-view-feed.service.js';

const capabilities: UiCapabilities = {
  components: [],
  surfaces: ['status', 'panel', 'notification'],
};
const message = (n: number, text: string) =>
  presentMessage(messageItem({ kind: 'message', id: uuidOf(n), text, reason: 'completed' }));

function collect(feed: MergedViewFeed) {
  const events: ViewFeedEvent[] = [];
  const stop = feed.subscribe((event) => events.push(event));

  return { events, stop };
}

describe('the merged view feed', () => {
  it('opens with a snapshot of the views it holds, and puts and removes as entries after it', () => {
    const channel = channelViewsFrames();
    const feed = new MergedViewFeed(channel.feed);
    const { events } = collect(feed);

    feed.place({ view: message(1, 'one'), order: 1, at: 1 });
    feed.place({ view: message(1, 'one again'), order: 1, at: 2 });
    feed.withdraw({ key: message(1, '').key, at: 3 });

    expect(
      events.map((event) => (event.type === 'entry' ? event.entry : event.snapshot)),
    ).toMatchObject([
      { type: 'snapshot', views: [] },
      { type: 'view_put', rev: 1, cursor: 's2' },
      { type: 'view_put', rev: 2, cursor: 's3' },
      { type: 'view_removed', cursor: 's4' },
    ]);
  });

  it('answers a later listener with a snapshot of what it holds, and starts the channel once', () => {
    const channel = channelViewsFrames();
    const feed = new MergedViewFeed(channel.feed);

    collect(feed);
    feed.place({ view: message(1, 'one'), order: 1, at: 1 });

    const second = collect(feed);

    expect(second.events).toHaveLength(1);
    expect(second.events[0]).toMatchObject({
      type: 'snapshot',
      snapshot: { views: [{ key: message(1, '').key }] },
    });
    expect(channel.subscribed()).toBe(1);
  });

  it('stops following the channel with its last listener, and follows again for the next', () => {
    const channel = channelViewsFrames();
    const feed = new MergedViewFeed(channel.feed);
    const first = collect(feed);

    first.stop();

    expect(channel.subscribed()).toBe(0);

    collect(feed);

    expect(channel.subscribed()).toBe(1);
  });

  it('keeps what it presents when the channel sends a snapshot, and adds the channel’s views to it', () => {
    const channel = channelViewsFrames();
    const feed = new MergedViewFeed(channel.feed);
    const { events } = collect(feed);

    feed.place({ view: message(1, 'one'), order: 5, at: 1 });
    channel.send({ type: 'snapshot', snapshot: channel.snapshotOf(['extension-view']) });

    const snapshot = events.at(-1);

    expect(snapshot?.type).toBe('snapshot');
    expect(
      viewsSnapshotSchema
        .parse(snapshot?.type === 'snapshot' ? snapshot.snapshot : {})
        .views.map(({ key }) => key)
        .sort(),
    ).toEqual(['extension-view', message(1, '').key].sort());
  });

  it('keeps what it presents when the channel opens again, which leaves a runtime no views', () => {
    const channel = channelViewsFrames();
    const feed = new MergedViewFeed(channel.feed);
    const runtime = createUiRuntime({ feed, capabilities });

    feed.place({ view: message(1, 'one'), order: 1, at: 1 });
    channel.send({ type: 'snapshot', snapshot: channel.snapshotOf(['extension-view']) });
    channel.send({ type: 'entry', entry: channel.openedEntry() });

    expect(runtime.views('transcript').map(({ key }) => key)).toEqual([message(1, '').key]);
  });

  it('asks the channel for its snapshot, and answers one of its own at once', async () => {
    const channel = channelViewsFrames();
    const feed = new MergedViewFeed(channel.feed);
    const { events } = collect(feed);

    feed.requestSnapshot();
    await Promise.resolve();

    expect(channel.snapshotsRequested()).toBe(1);
    expect(events.filter(({ type }) => type === 'snapshot')).toHaveLength(2);
  });

  it('hands the channel’s entries on with its own cursors, after every snapshot it gave', () => {
    const channel = channelViewsFrames();
    const feed = new MergedViewFeed(channel.feed);
    const { events } = collect(feed);

    channel.send({ type: 'snapshot', snapshot: channel.snapshotOf([]) });
    channel.send({ type: 'entry', entry: channel.putEntry({ key: 'extension-view', rev: 1 }) });

    const cursors = events.map((event) =>
      event.type === 'entry'
        ? (event.entry as { cursor: string }).cursor
        : (event.snapshot as { cursor: string }).cursor,
    );

    expect(cursors).toEqual(['s1', 's2', 's3']);
  });
});

describe('a runtime over the merged feed', () => {
  it('shows what is presented on its surface, then what changes, and the channel’s views beside them', () => {
    const channel = channelViewsFrames();
    const feed = new MergedViewFeed(channel.feed);
    const runtime = createUiRuntime({ feed, capabilities });

    feed.place({ view: message(1, 'first'), order: 1, at: 1 });
    channel.send({ type: 'snapshot', snapshot: channel.snapshotOf(['extension-view']) });
    feed.place({ view: message(2, 'second'), order: 9, at: 2 });
    feed.place({ view: message(1, 'first, revised'), order: 1, at: 3 });

    const views = runtime.views('transcript');

    expect(views.map(({ key }) => key)).toEqual([
      message(1, '').key,
      'extension-view',
      message(2, '').key,
    ]);
    expect(JSON.stringify(views[0]?.root)).toContain('revised');

    runtime.close();
  });

  it('draws the views of a runtime made later at once, without waiting for the channel', () => {
    const channel = channelViewsFrames();
    const feed = new MergedViewFeed(channel.feed);

    createUiRuntime({ feed, capabilities }).close();
    feed.place({ view: message(1, 'first'), order: 1, at: 1 });

    const later = createUiRuntime({ feed, capabilities });

    expect(later.views('transcript')).toHaveLength(1);
    later.close();
  });

  it('places a panel, a status and a notification on their own surfaces, as it announced', () => {
    const channel = channelViewsFrames();
    const feed = new MergedViewFeed(channel.feed);
    const runtime = createUiRuntime({ feed, capabilities });

    feed.place({
      view: { ...message(1, 'x'), key: 'approval.a', surface: 'panel', title: 'Approval' },
      order: 1,
      at: 1,
    });
    feed.place({ view: { ...message(2, 'y'), key: 'usage', surface: 'status' }, order: 2, at: 2 });

    expect(runtime.views('panel')).toHaveLength(1);
    expect(runtime.views('status')).toHaveLength(1);
    expect(runtime.views('transcript')).toHaveLength(0);
  });
});
