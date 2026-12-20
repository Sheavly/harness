import { describe, expect, it } from 'vitest';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import type { AttachedUiCapabilities } from '@sheavly/protocol/subscription/subscription.types';
import { subscribeChannels } from '../../client/subscribe.helper.js';
import { channelOf, endedAs } from '../../testing/frames.fake.js';
import { DROP, served } from '../../testing/subscription-server.fake.js';
import { viewsSnapshot } from '../../testing/views-frames.fake.js';
import { watchViews } from '../watch-views.helper.js';

const ID = conversationIdSchema.parse('00000000-0000-4000-8000-0000000000ab');

const capabilities: AttachedUiCapabilities = {
  catalogue: { major: 1, minor: 0 },
  components: ['row', 'badge'],
  surfaces: ['status', 'panel'],
  sources: ['frames'],
  input: ['key', 'text'],
};
const over = endedAs({ name: 'views', reason: 'completed' });

describe('a UI that says what it can draw', () => {
  it('has watchViews send it as ui on every connection it opens, so a resume counts the UI again', async () => {
    const world = served({
      connections: [[viewsSnapshot({ n: 1, views: [] }), DROP], [over]],
    });
    const watch = await watchViews({
      client: world.client,
      id: ID,
      onChange: () => undefined,
      signal: new AbortController().signal,
      capabilities,
    });

    await watch.ended;

    expect(world.asked().map(({ ui }) => ui)).toEqual([capabilities, capabilities]);
    expect(world.asked()[1]?.subscriptions).toEqual([{ channel: 'views', from: 's1' }]);
  });

  it('sends nothing when it is not given: a request as it was before ui existed', async () => {
    const world = served({ connections: [[over]] });
    const watch = await watchViews({
      client: world.client,
      id: ID,
      onChange: () => undefined,
      signal: new AbortController().signal,
    });

    await watch.ended;

    expect(world.asked()[0]).toEqual({ subscriptions: [{ channel: 'views', from: 'snapshot' }] });
    expect(world.asked()[0]).not.toHaveProperty('ui');
  });

  it('is taken by subscribeChannels too, which is what watchViews follows through', async () => {
    const world = served({ connections: [[over]] });
    const frames = await subscribeChannels({
      client: world.client,
      id: ID,
      subscriptions: [{ channel: channelOf('views'), from: 'now' }],
      signal: new AbortController().signal,
      capabilities,
    });

    for await (const frame of frames) expect(frame.channel).toBe('views');

    expect(world.asked()[0]).toEqual({
      subscriptions: [{ channel: 'views', from: 'now' }],
      ui: capabilities,
    });
  });

  it('is not checked by the client: a value off the type goes as it is, for the contract to refuse', async () => {
    const world = served({ connections: [[over]] });
    const offTheType = { ...capabilities, input: ['voice'] } as unknown as AttachedUiCapabilities;
    const watch = await watchViews({
      client: world.client,
      id: ID,
      onChange: () => undefined,
      signal: new AbortController().signal,
      capabilities: offTheType,
    });

    await watch.ended;

    // The fake reads each call with the contract's own schema, which refuses it.
    expect(() => world.asked()).toThrow();
  });
});
