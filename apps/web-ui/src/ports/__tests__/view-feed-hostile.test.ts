import { describe, expect, it, vi } from 'vitest';
import { viewsSnapshot } from '@sheavly/client/testing/views-frames.fake';
import { createUiRuntime } from '@sheavly/ui-runtime/runtime/runtime.helper';
import { rawStreamClient } from '../../testing/raw-stream-client.fake.js';
import { SCRIPTED_ID } from '../../testing/scripted-channels.fake.js';
import { viewFeedOf } from '../view-feed.helper.js';

const SNAPSHOT = `event: snapshot\ndata: ${JSON.stringify(viewsSnapshot({ n: 0, views: [] }))}\n\n`;

/**
 * What the feed delivered and told when a server sent `text` as its stream. The stream then ends
 * and the reconnect is refused, which is the failure `onFailure` is waited for.
 */
async function afterStream(text: string) {
  const { client } = rawStreamClient(text);
  const onFailure = vi.fn();
  const feed = viewFeedOf({ client, id: SCRIPTED_ID, onFailure });
  const delivered = vi.fn();
  const runtime = createUiRuntime({ feed, capabilities: { components: [], surfaces: [] } });

  feed.subscribe(delivered);
  await vi.waitFor(() => expect(onFailure).toHaveBeenCalled());

  return { runtime, delivered, onFailure };
}

describe('viewFeedOf with a server that sends what it should not', () => {
  it('delivers a good snapshot, which is what the cases below are measured against', async () => {
    const { delivered } = await afterStream(SNAPSHOT);

    expect(delivered).toHaveBeenCalledTimes(1);
    expect(delivered.mock.calls[0]?.[0]).toMatchObject({ type: 'snapshot' });
  });

  it.each([
    ['a frame that is not JSON', 'event: entry\ndata: {not json\n\n'],
    ['a frame of no known shape', 'event: entry\ndata: {"type":"view_put","key":1}\n\n'],
    ['a snapshot of the wrong shape', 'event: snapshot\ndata: {"views":"nope"}\n\n'],
    ['an event with a name that is no event', 'event: <script>\ndata: {}\n\n'],
  ])('lets %s reach no runtime: the client throws on it and the feed ends', async (_name, text) => {
    // The client throws on a frame of a known type that does not parse, so the good frame after
    // it is never read: the stream is dropped and, refused on the retry, lost.
    const { runtime, delivered, onFailure } = await afterStream(`${text}${SNAPSHOT}`);

    expect(delivered).not.toHaveBeenCalled();
    expect(runtime.views('transcript')).toEqual([]);
    expect(onFailure).toHaveBeenCalledTimes(1);
  });
});
