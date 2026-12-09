import { rm } from 'node:fs/promises';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import { createClient } from '@sheavly/client/client/client.helper';
import { ChannelFailedError, RefusedError } from '@sheavly/client/errors/client.errors';
import { watchViews } from '@sheavly/client/views/watch-views.helper';
import type { ViewsFrameEvent } from '@sheavly/client/views/views.types';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import type { ViewsState } from '@sheavly/protocol/views/views.types';
import { readChannel, shapeOf } from '@sheavly/runtime/testing/stored-channels.fake';
import { progressOps, putRequest } from '@sheavly/runtime/testing/views-world.fake';
import { openConversationStore } from '@sheavly/storage/conversation-format/open-conversation-store.helper';
import { useTempFolders } from '@sheavly/testing/files/temp-folders.fake';
import { until } from '@sheavly/testing/wait/until.fake';
import { reply, testApi } from '../../testing/api.fake.js';
import { cuttableClient } from '../../testing/cuttable-client.fake.js';
import { useOpenedServers } from '../../testing/opened-servers.fake.js';
import { servedConversation } from '../../testing/served-conversation.fake.js';
import { framesOf } from '../../testing/subscription-frames.fake.js';
import { TEST_TOKEN } from '../../testing/testing.constants.js';

// A conversation's views followed through the client over the real routes: the registry's state
// reached by a client that starts from the snapshot, kept across a cut connection with nothing
// missed or repeated, served again from the files once the conversation is reopened, left out for a
// client that does not ask for them, and refused as the other channels are.

const servers = useOpenedServers();
const folders = useTempFolders({ prefix: 'views-run-', names: ['app'] });

// Every watch started here, so one a failing test leaves open does not hold its fetch to teardown.
const stops: AbortController[] = [];

afterEach(() => {
  for (const stop of stops.splice(0)) stop.abort();
});

const build = { by: 'extension', extension: 'build' } as const;

type Served = Awaited<ReturnType<typeof servedConversation>>;

/** The views registry of the served conversation. */
function registryOf(world: Pick<Served, 'harness'>) {
  const registry = world.harness.viewsChannel;

  if (!registry) throw new Error('a kept conversation has a views registry');

  return registry;
}

/** Waits until what `watch` holds is the views of the snapshot `expected`. */
const untilViews = (watch: { views: () => ViewsState }, expected: ViewsState) =>
  until(() => isDeepStrictEqual(watch.views().views, expected.views));

/** Puts a second view and patches the first, then answers the views as stored (the patch is flushed). */
async function changeViews(world: Pick<Served, 'harness'>, key: string) {
  const registry = registryOf(world);

  registry.put(putRequest({ key }));
  registry.patch({ owner: build, key: 'main', ops: progressOps(0.5) });

  return registry.snapshot();
}

/** The position an entry frame holds in the channel. */
const positionOf = (event: ViewsFrameEvent) =>
  event.type === 'entry' ? Number(event.entry.cursor.slice(1)) : -1;

/** What `watchViews` follows for `world` through `client`, with the frames it took in `taken`. */
async function watching(params: {
  client: ReturnType<typeof createClient>;
  world: Pick<Served, 'conversation'>;
}) {
  const stop = new AbortController();
  const taken: ViewsFrameEvent[] = [];

  stops.push(stop);

  const watch = await watchViews({
    client: params.client,
    id: params.world.conversation,
    onChange: () => undefined,
    onFrame: (event) => taken.push(event),
    signal: stop.signal,
  });

  return { watch, taken, stop };
}

/** Reopens `world`'s stored conversation in a second app over `store`, served on a real port. */
async function reopenedByAnotherApp(params: {
  world: Pick<Served, 'id' | 'conversation'>;
  store: Served['store'];
}) {
  const second = testApi({ go: [reply('done')] }, params.store);
  const reopened = await second.request(`/stored-conversations/${params.world.id}/reopen`, {
    method: 'POST',
  });
  const client = createClient({
    url: await servers.listen(second.app.fetch),
    token: TEST_TOKEN,
  });
  const reopenedWorld = {
    conversation: params.world.conversation,
    harness: second.conversations.get(params.world.conversation).harness,
  };

  return { reopened, client, reopenedWorld };
}

describe('a conversation’s views, followed through the client over HTTP', () => {
  it('start from the snapshot and follow a view put, patched and removed, to the registry’s own state', async () => {
    const world = await servedConversation({ servers });
    const registry = registryOf(world);

    registry.put(putRequest());

    const { watch, taken, stop } = await watching({ client: world.client, world });

    await until(() => watch.views().views.length === 1);

    const stored = await changeViews(world, 'second');

    await untilViews(watch, stored);
    registry.remove({ owner: build, key: 'second' });
    await untilViews(watch, await registry.snapshot());

    stop.abort();
    await watch.ended;

    expect(watch.views().views.map(({ key }) => key)).toEqual(['main']);
    expect(taken.map(({ type }) => type)).toEqual(['snapshot', 'entry', 'entry', 'entry']);
  });

  it('keep what the client has across a cut connection, with no entry missed and none repeated', async () => {
    const world = await servedConversation({ servers });
    const { client, network } = cuttableClient(world);
    const registry = registryOf(world);

    registry.put(putRequest());

    const { watch, taken, stop } = await watching({ client, world });

    await until(() => watch.views().views.length === 1);

    // The connection ends, and the views change while it is down.
    network.cut();
    await changeViews(world, 'while-away');

    const stored = await registry.snapshot();

    await untilViews(watch, stored);
    stop.abort();
    await watch.ended;

    const entries = taken.filter(({ type }) => type === 'entry').map(positionOf);
    const [snapshot] = taken;
    const first = snapshot?.type === 'snapshot' ? Number(snapshot.snapshot.cursor.slice(1)) : -1;

    expect(network.opened()).toBe(2);
    // One snapshot, at the start: the second connection resumed by cursor, it did not start over.
    expect(taken.map(({ type }) => type)).toEqual(['snapshot', ...entries.map(() => 'entry')]);
    // Each entry after the snapshot once, in the order written: a gap or a repeat breaks this.
    expect(entries).toEqual(entries.map((_position, index) => first + 1 + index));
    expect(entries.length).toBeGreaterThanOrEqual(2);
  });

  it('are served again from the files once the conversation is closed and reopened, and followed on from there', async () => {
    const world = await servedConversation({ servers });
    const registry = registryOf(world);

    registry.put(putRequest());
    registry.put(putRequest({ owner: { by: 'harness' }, key: 'status', surface: 'status' }));

    const before = await changeViews(world, 'second');
    const first = await watching({ client: world.client, world });

    await untilViews(first.watch, before);

    const ended = first.watch.ended.catch((caughtError: unknown) => caughtError);

    await world.api.request(`/conversations/${world.id}`, { method: 'DELETE' });
    expect(await ended).toBeInstanceOf(ChannelFailedError);

    // Another process on the same files.
    const { reopened, client, reopenedWorld } = await reopenedByAnotherApp({
      world,
      store: world.store,
    });
    const again = await watching({ client, world: reopenedWorld });

    expect(reopened.status).toBe(200);
    await untilViews(again.watch, before);

    registryOf(reopenedWorld).put(putRequest({ key: 'after-reopen' }));
    await untilViews(again.watch, await registryOf(reopenedWorld).snapshot());

    again.stop.abort();
    await again.watch.ended;

    expect(again.watch.views().views.map(({ key }) => key)).toEqual([
      'main',
      'status',
      'second',
      'after-reopen',
    ]);
    // It starts from the snapshot of the files, and the new life continues their numbering.
    expect(again.taken.map(({ type }) => type)).toEqual(['snapshot', 'entry']);
    expect(again.taken.map(positionOf)).toEqual([-1, Number(before.cursor.slice(1)) + 1]);
  });

  it('serve a conversation kept with no views channel file as empty, and write its first view to a new channel from s0', async () => {
    const open = () => openConversationStore({ folder: folders.app, onProblem: () => undefined });
    const world = await servedConversation({ servers, store: open() });

    await world.api.request(`/conversations/${world.id}`, { method: 'DELETE' });
    await rm(path.join(folders.app, 'conversations', world.id, 'channels', 'views.jsonl'), {
      force: true,
    });

    // Another process on the same files, which has no views channel to read.
    const store = open();
    const { reopened, client, reopenedWorld } = await reopenedByAnotherApp({ world, store });
    const { watch, taken, stop } = await watching({ client, world: reopenedWorld });

    expect(reopened.status).toBe(200);
    expect(watch.views().views).toEqual([]);

    registryOf(reopenedWorld).put(putRequest());
    await until(() => watch.views().views.length === 1);
    await registryOf(reopenedWorld).flush();
    stop.abort();
    await watch.ended;

    expect(taken.map(({ type }) => type)).toEqual(['snapshot', 'entry']);
    expect(shapeOf(await readChannel({ store, id: world.conversation, channel: 'views' }))).toEqual(
      ['opened s0', 'view_put s1'],
    );
  });
});

describe('a client that does not ask for the views', () => {
  it('is told of the tree and the usage as before, and of nothing on the views channel', async () => {
    const world = await servedConversation({ servers, replies: [reply('one'), reply('two')] });

    registryOf(world).put(putRequest());

    const next = framesOf(
      await world.client.open('streamChannels', {
        id: world.id,
        body: {
          subscriptions: [
            { channel: 'tree', from: 'snapshot' },
            { channel: 'usage', from: 'snapshot' },
          ],
        },
      }),
    );
    const seen = [await next(), await next()];

    registryOf(world).put(putRequest({ key: 'later' }));
    const run = world.api.runOf({ id: world.id, text: 'go' });

    // The run is read to its end; what it says is not this test's.
    while (!(await run.next()).done);

    // The run's usage entry comes after both snapshots, among whatever else the tree says.
    for (let frame = await next(); frame; frame = await next()) {
      seen.push(frame);

      if (frame.frame.type === 'node_usage') break;
    }

    const channels = seen.map((each) => (each?.frame as { channel?: string }).channel);

    expect(channels.slice(0, 2).sort()).toEqual(['tree', 'usage']);
    expect(new Set(channels)).not.toContain('views');
    expect(seen.at(-1)?.frame.type).toBe('node_usage');
  });
});

describe('what the views channel refuses', () => {
  const ask = (world: Served, token?: string) =>
    world.api.app.request(`/conversations/${world.id}/subscribe`, {
      method: 'QUERY',
      headers: {
        ...(token && { authorization: `Bearer ${token}` }),
        'content-type': 'application/json',
      },
      body: JSON.stringify({ subscriptions: [{ channel: 'views', from: 'snapshot' }] }),
    });

  it('wants the token, as every route does', async () => {
    const world = await servedConversation({ servers });

    expect((await ask(world)).status).toBe(401);
    expect((await ask(world, 'not-the-token')).status).toBe(401);

    const accepted = await ask(world, TEST_TOKEN);

    await accepted.body?.cancel();
    expect(accepted.status).toBe(200);
  });

  it('is not found for a conversation that is not there, as the other channels are', async () => {
    const world = await servedConversation({ servers });
    const absent = conversationIdSchema.parse('00000000-0000-4000-8000-000000000000');

    const refusal = await watchViews({
      client: world.client,
      id: absent,
      onChange: () => undefined,
      signal: new AbortController().signal,
    }).catch((caughtError: unknown) => caughtError);

    expect(refusal).toBeInstanceOf(RefusedError);
    expect(refusal).toMatchObject({ status: 404, code: 'not_found' });
  });
});
