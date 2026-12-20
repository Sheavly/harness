import { describe, expect, it } from 'vitest';
import { watchViews } from '@sheavly/client/views/watch-views.helper';
import { defineExtension } from '@sheavly/extension/extension/extension.utils';
import type { ExtensionUi, Presence } from '@sheavly/extension/ui/ui.types';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import type { AttachedUiCapabilities } from '@sheavly/protocol/subscription/subscription.types';
import { until } from '@sheavly/testing/wait/until.fake';
import { manifestOf } from '../../testing/manifest.fake.js';
import { useServedExtensions } from '../../testing/served-extensions.fake.js';
import { TEST_TOKEN } from '../../testing/testing.constants.js';

// What an extension learns of the UIs attached to its conversation, through the real routes: a UI
// that follows the views channel with its capabilities is counted while it follows, a request the
// contract refuses is refused before anything counts, and a request from before `ui` existed still
// works and counts as a UI that draws the transcript only.

const served = useServedExtensions();

const capabilities: AttachedUiCapabilities = {
  catalogue: { major: 1, minor: 0 },
  components: ['media'],
  surfaces: ['prompt', 'panel'],
  sources: ['frames'],
  input: ['key'],
};

/** An extension that may show on the transcript, and keeps its `context.ui` for the test. */
function watcher() {
  const held: { ui?: ExtensionUi } = {};
  const extension = defineExtension({
    manifest: manifestOf({
      name: 'watcher',
      ui: { views: ['watcher.board'], surfaces: ['transcript'] },
    }),
    activate: ({ ui }) => {
      held.ui = ui;

      return {};
    },
  });

  return {
    extension,
    ui: () => {
      if (!held.ui) throw new Error('watcher has not activated');

      return held.ui;
    },
  };
}

/** A conversation served over HTTP whose extension `watcher` hears each change of presence. */
async function listening(onProblem?: (error: unknown) => void) {
  const extension = watcher();
  const world = await served.serve({ extensions: [extension.extension], kept: true, onProblem });
  const heard: Presence[] = [];

  extension.ui().onPresence((presence) => heard.push(presence));

  return { ...extension, world, heard, id: conversationIdSchema.parse(world.id) };
}

/** `QUERY /subscribe` with `body`, as a client sends it. */
const subscribing = (params: {
  world: Awaited<ReturnType<typeof listening>>['world'];
  body: object;
}) =>
  params.world.api.app.request(`/conversations/${params.world.id}/subscribe`, {
    method: 'QUERY',
    headers: { authorization: `Bearer ${TEST_TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify(params.body),
  });

describe('an extension that listens for the UIs attached to its conversation', () => {
  it('is told when a UI that follows the views with its capabilities attaches, and again when it leaves', async () => {
    const { world, id, heard, ui } = await listening();
    const stop = new AbortController();

    expect(ui().presence().subscribers).toBe(0);

    const watch = await watchViews({
      client: world.client,
      id,
      onChange: () => undefined,
      signal: stop.signal,
      capabilities,
    });

    await until(() => heard.length === 1);

    expect(heard[0]).toEqual({
      subscribers: 1,
      surfaces: new Set(['prompt', 'panel']),
      components: new Set(['media']),
      sources: new Set(['frames']),
    });
    expect(ui().presence()).toEqual(heard[0]);

    stop.abort();
    await watch.ended;
    await until(() => heard.length === 2);

    expect(heard[1]).toEqual({
      subscribers: 0,
      surfaces: new Set(),
      components: new Set(),
      sources: new Set(),
    });
  });

  it('counts a UI that sent no capabilities as one that draws the transcript only', async () => {
    const { world, id, heard } = await listening();
    const stop = new AbortController();
    const watch = await watchViews({
      client: world.client,
      id,
      onChange: () => undefined,
      signal: stop.signal,
    });

    await until(() => heard.length === 1);

    expect(heard[0]).toMatchObject({ subscribers: 1, surfaces: new Set() });

    stop.abort();
    await watch.ended;
  });

  it('has a listener that throws or rejects reported to the app, and the request and the other listener go on', async () => {
    const problems: unknown[] = [];
    const escaped: unknown[] = [];
    const onEscape = (error: unknown) => escaped.push(error);

    process.on('uncaughtException', onEscape);
    process.on('unhandledRejection', onEscape);

    try {
      const { world, id, heard, ui } = await listening((error) => void problems.push(error));
      const stop = new AbortController();

      ui().onPresence(() => {
        throw new Error('a listener that throws');
      });
      ui().onPresence(() => Promise.reject(new Error('a listener that rejects')));

      const watch = await watchViews({
        client: world.client,
        id,
        onChange: () => undefined,
        signal: stop.signal,
        capabilities,
      });

      await until(() => heard.length === 1);
      stop.abort();
      await watch.ended;
      await until(() => heard.length === 2);
      // Two changes, each told to both failing listeners.
      await until(() => problems.length === 4);

      expect(problems.map((error) => (error as Error).message).sort()).toEqual([
        'a listener that rejects',
        'a listener that rejects',
        'a listener that throws',
        'a listener that throws',
      ]);
      expect(escaped).toEqual([]);
    } finally {
      process.off('uncaughtException', onEscape);
      process.off('unhandledRejection', onEscape);
    }
  });

  it('is told nothing for a request that follows the tree only', async () => {
    const { world, heard } = await listening();
    const response = await subscribing({
      world,
      body: { subscriptions: [{ channel: 'tree', from: 'now' }] },
    });

    expect(response.status).toBe(200);
    await response.body?.cancel();
    expect(heard).toEqual([]);
  });
});

describe('a subscribe request with capabilities the contract refuses', () => {
  const views = [{ channel: 'views', from: 'now' }];

  it.each([
    ['a field that is not one it knows', { subscriptions: views, ui: { ...capabilities, x: 1 } }],
    [
      'an input it does not know',
      { subscriptions: views, ui: { ...capabilities, input: ['voice'] } },
    ],
    [
      'a component named twice',
      { subscriptions: views, ui: { ...capabilities, components: ['media', 'media'] } },
    ],
    [
      'capabilities with no views channel to describe',
      { subscriptions: [{ channel: 'tree', from: 'now' }], ui: capabilities },
    ],
  ])('is bad_request (400) for %s, and counts nothing', async (_name, body) => {
    const { world, heard, ui } = await listening();
    const response = await subscribing({ world, body });

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: 'bad_request' } });
    expect(heard).toEqual([]);
    expect(ui().presence().subscribers).toBe(0);
  });

  it('still serves a request that has none, as before', async () => {
    const { world, heard } = await listening();
    const response = await subscribing({ world, body: { subscriptions: views } });

    expect(response.status).toBe(200);
    await until(() => heard.length === 1);
    await response.body?.cancel();
    await until(() => heard.length === 2);
    expect(heard.map(({ subscribers }) => subscribers)).toEqual([1, 0]);
  });
});
