import { serve } from '@hono/node-server';
import net from 'node:net';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { watchTreeApprovals } from '@sheavly/client/approvals/watch-tree-approvals.helper';
import { createClient } from '@sheavly/client/client/client.helper';
import { followNode } from '@sheavly/client/nodes/follow-node.helper';
import type { NodeChannelEntry } from '@sheavly/client/nodes/nodes.types';
import { cursorNumber } from '@sheavly/protocol/channel/channel.utils';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import { toolCall } from '@sheavly/testing/provider/routed-provider.fake';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import { reply, testApi } from '../../testing/api.fake.js';
import { ranPrompt } from '../../testing/channel-run.fake.js';
import { streamEntries } from '../../testing/stream-route.fake.js';
import { TEST_TOKEN } from '../../testing/testing.constants.js';
import { SSE_QUEUE_LIMIT } from '../api.constants.js';

// End to end, over real sockets: a real HTTP server, a proxy that cuts the connections, and the
// client UIs use. The in-process tests cover each piece; these cover them together. The last two
// tests are of the conversation stream route itself: how it cuts a consumer that does not read.

const asks = () => [
  toolCall({ id: 'c1', name: 'ask', input: {} }),
  { type: 'done' as const, stopReason: 'tool_use' as const },
];

/**
 * The two things one approval makes a UI hear, in order, with the id the registry issued: its ids
 * are random, so the test reads it from the request it heard. When no request was heard it says
 * so, which no heard list equals, so a missing or repeated one fails the comparison.
 */
function askedThenGone(heard: readonly string[]): string[] {
  const [asked] = heard;
  const id = asked?.startsWith('asked:') ? asked.slice('asked:'.length) : '';

  return id === '' ? ['no approval was asked'] : [`asked:${id}`, `gone:${id}`];
}

/** The texts of the prompts whose runs `entries` say started, in the order they did. */
const promptsStarted = (entries: readonly NodeChannelEntry[]) =>
  entries.flatMap((entry) => (entry.type === 'run_started' ? [entry.text] : []));

/** A TCP proxy to `port` that can cut every connection through it, as a flaky network does. */
async function proxyTo(port: number) {
  const sockets = new Set<net.Socket>();
  let connections = 0;
  const server = net.createServer((client) => {
    const upstream = net.connect(port, '127.0.0.1');
    const drop = () => {
      client.destroy();
      upstream.destroy();
      sockets.delete(client);
      sockets.delete(upstream);
    };

    connections += 1;
    sockets.add(client);
    sockets.add(upstream);
    client.pipe(upstream);
    upstream.pipe(client);
    for (const socket of [client, upstream]) socket.on('error', drop).on('close', drop);
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

  return {
    url: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`,
    connections: () => connections,
    sever: () => {
      for (const socket of sockets) socket.destroy();
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

describe('a client over a connection that drops', () => {
  const cleanups: (() => Promise<void>)[] = [];

  afterEach(async () => {
    for (const cleanup of cleanups.splice(0)) await cleanup();
  });

  /** Serves a test API on a real port, and gives its address, port and conversations. */
  async function listen(api: ReturnType<typeof testApi>) {
    const server = await new Promise<ReturnType<typeof serve>>((resolve) => {
      const started = serve({ fetch: api.app.fetch, hostname: '127.0.0.1', port: 0 }, () =>
        resolve(started),
      );
    });
    const port = (server.address() as AddressInfo).port;

    cleanups.push(async () => {
      await api.conversations.closeAll();
      if ('closeAllConnections' in server) server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    });

    return { url: `http://127.0.0.1:${String(port)}`, port, ...api };
  }

  /**
   * A conversation behind the proxy, its main agent's channel followed through `followNode` as a
   * front end follows it: reopened after the last entry, or at `now` when it had none. `wait` is the
   * pause between attempts. The prompts go by the direct route, so they do not depend on the
   * followed connection; the first prompt's text is `first`.
   */
  async function followedMain(params: { from: 'start' | 'now'; wait: () => Promise<void> }) {
    const api = await listen(testApi({ first: [reply('1'), reply('2'), reply('3')] }));
    const proxy = await proxyTo(api.port);

    cleanups.push(proxy.close);

    // Resolves when the first bytes of a stream (its head frame) have reached the client, so a test
    // cuts the network only after that, not after a guess at how long it takes.
    const arrived = Promise.withResolvers<undefined>();
    const client = createClient({
      url: proxy.url,
      token: TEST_TOKEN,
      reconnect: { wait: params.wait },
      fetch: async (input, init) => {
        const response = await fetch(input, init);

        if (!response.body) return response;

        return new Response(
          response.body.pipeThrough(
            new TransformStream<Uint8Array, Uint8Array>({
              transform(chunk, controller) {
                arrived.resolve(undefined);
                controller.enqueue(chunk);
              },
            }),
          ),
          response,
        );
      },
    });
    const direct = createClient({ url: api.url, token: TEST_TOKEN });
    const { id } = await direct.call('startConversation', { body: {} });
    const main = (await direct.call('getTree', { id })).nodes.find(
      (node) => node.kind === 'agent' && node.parent === undefined,
    );

    if (!main) throw new Error('the conversation has no main agent');

    const stop = new AbortController();
    const got: NodeChannelEntry[] = [];
    const entries = await followNode({
      client,
      id,
      node: main.id,
      from: params.from,
      signal: stop.signal,
    });
    const following = (async () => {
      for await (const entry of entries) got.push(entry);
    })();

    return { proxy, direct, id, stop, following, got, arrived: arrived.promise };
  }

  /**
   * A conversation that asks for approval, watched through the proxy by a UI that answers (by the
   * direct route, so an answer does not depend on the watched connection). `cutWhenAsked` drops the
   * network right after the request is heard.
   */
  async function watchedConversation(params: { cutWhenAsked: boolean; fastReconnect?: boolean }) {
    const api = await listen(testApi({ go: [asks, reply('done')] }));
    const proxy = await proxyTo(api.port);

    cleanups.push(proxy.close);

    const viaProxy = createClient({
      url: proxy.url,
      token: TEST_TOKEN,
      ...(params.fastReconnect && {
        reconnect: { wait: () => new Promise((resolve) => setTimeout(resolve, 50)) },
      }),
    });
    const direct = createClient({ url: api.url, token: TEST_TOKEN });
    const { id } = await direct.call('startConversation', { body: {} });
    const heard: string[] = [];
    const stop = new AbortController();
    const { ended } = await watchTreeApprovals({
      client: viaProxy,
      id,
      signal: stop.signal,
      onApproval: ({ request }) => {
        heard.push(`asked:${request.id}`);

        if (params.cutWhenAsked) proxy.sever();
        void direct.send('answerApproval', {
          id,
          approval: request.id,
          body: { response: { decision: 'approve' } },
        });
      },
      onGone: (approval) => heard.push(`gone:${approval}`),
    });

    /** Runs the prompt to its end, then waits until the watcher has heard the answer. */
    const run = async () => {
      await ranPrompt({ client: direct, id, text: 'go' });

      await vi.waitFor(() => {
        expect(heard.some((each) => each.startsWith('gone:'))).toBe(true);
      });
      stop.abort();
      await ended;
    };

    const { approvals } = api.conversations.get(conversationIdSchema.parse(id)).harness;

    return { proxy, direct, id, heard, run, approvals };
  }

  it('keeps answering approvals after the connection is cut, and hears each one once', async () => {
    const { proxy, direct, id, heard, run } = await watchedConversation({ cutWhenAsked: true });

    await run();

    // Each approval told of once and told gone once, in order, although the tree was cut between.
    expect(heard).toEqual(askedThenGone(heard));
    expect(proxy.connections()).toBeGreaterThanOrEqual(2);

    const history = await direct.call('getMessages', { id });

    expect(JSON.stringify(history.messages)).toContain('done');
  });

  it('listens for approvals again once reconnected, so one asked afterwards is answered', async () => {
    const { proxy, heard, run, approvals } = await watchedConversation({
      cutWhenAsked: false,
      fastReconnect: true,
    });
    const before = proxy.connections();

    // Cut, and wait until the watcher is back on a new connection, listening, before the prompt runs.
    proxy.sever();
    await vi.waitFor(() => {
      expect(proxy.connections()).toBeGreaterThan(before);
      expect(approvals.listening).toBe(true);
    });

    await run();

    expect(heard).toEqual(askedThenGone(heard));
  });

  it('cuts a stream consumer that does not read, and a client that resumes gets every entry once', async () => {
    const api = await listen(testApi({}, new MemoryConversationStore()));
    const client = createClient({ url: api.url, token: TEST_TOKEN });
    const { id } = await client.call('startConversation', { body: {} });
    const { sessions, mainSession } = api.conversations.get(conversationIdSchema.parse(id)).harness;
    const made: number[] = [];

    sessions.subscribeEntries((entry) => made.push(entry.seq));

    // The stream is opened and left unread, so the socket's buffers fill and entries queue up.
    const unread = await client.open('streamConversation', { id, body: {} });
    const text = 'x'.repeat(32_000);

    for (let i = 0; i < SSE_QUEUE_LIMIT + 300; i++) {
      sessions.publish({
        sessionId: mainSession.id,
        event: { seq: i, type: 'text_delta', text },
      });
      // Lets the server write, so the socket's own buffer is what fills.
      if (i % 50 === 0) await new Promise((resolve) => setImmediate(resolve));
    }

    // Now the client reads what the server kept for it. The stream has no end of its own, so one
    // that ends before the last entry was cut: that is the slow-consumer policy at work.
    const lastSeq = made.at(-1) ?? 0;
    const first: number[] = [];

    for await (const { entry } of streamEntries(unread)) {
      first.push(entry.seq);
      if (entry.seq === lastSeq) break;
    }

    expect(first.at(-1) ?? -1).toBeLessThan(lastSeq);

    // It resumes after the last entry it got (or from the start, if it got none), and the two
    // reads together are everything the conversation made, once each and in order.
    const resumed = await client.open('streamConversation', {
      id,
      body: { replay: true },
      ...(first.length > 0 && { lastEventId: first.at(-1) ?? 0 }),
    });
    const rest: number[] = [];

    for await (const { entry } of streamEntries(resumed)) {
      rest.push(entry.seq);
      if (entry.seq === lastSeq) break;
    }

    expect([...first, ...rest].filter((seq) => seq >= (made[0] ?? 0))).toEqual(made);
  }, 60_000);

  it('follows a node’s channel across a cut, each entry once and in order', async () => {
    const { proxy, direct, id, stop, following, got } = await followedMain({
      from: 'start',
      wait: () => new Promise((resolve) => setTimeout(resolve, 20)),
    });
    const dones = () =>
      got.filter((entry) => entry.type === 'event' && entry.event.type === 'done');

    // The first run reaches the followed channel before the network drops.
    await ranPrompt({ client: direct, id, text: 'first' });
    await vi.waitFor(() => expect(dones()).toHaveLength(1));

    // Cut while it is following, run more while it is down, and wait for it to catch up.
    const connections = proxy.connections();

    proxy.sever();
    await ranPrompt({ client: direct, id, text: 'second' });
    await ranPrompt({ client: direct, id, text: 'third' });
    await vi.waitFor(() => expect(dones()).toHaveLength(3));
    stop.abort();
    await following;

    expect(proxy.connections()).toBeGreaterThan(connections);
    // Everything from the channel's first entry, once each and in order, across the cut.
    const numbers = got.map((entry) => cursorNumber(entry.cursor));

    expect(numbers).toEqual(numbers.map((_, index) => (numbers[0] ?? 0) + index));
    expect(promptsStarted(got)).toEqual(['first', 'second', 'third']);
  }, 30_000);

  it('misses nothing made while it was down, even when it had received no entry yet', async () => {
    const outage = Promise.withResolvers<undefined>();
    const { proxy, direct, id, stop, following, got, arrived } = await followedMain({
      from: 'now',
      wait: () => outage.promise,
    });

    // The channel is open and has delivered no entry, only its head frame; the network drops.
    await arrived;
    proxy.sever();
    await ranPrompt({ client: direct, id, text: 'first' });
    outage.resolve(undefined);
    await ranPrompt({ client: direct, id, text: 'second' });
    await vi.waitFor(() => expect(promptsStarted(got)).toHaveLength(2));
    stop.abort();
    await following;

    // The head frame gave a cursor to resume after, although no entry had arrived, so what was made
    // in between is delivered: once, and before what came after.
    expect(promptsStarted(got)).toEqual(['first', 'second']);
  }, 30_000);

  it('cuts a stream whose reader falls behind before the run’s done, and the rest is there on resume', async () => {
    const huge = Array.from({ length: SSE_QUEUE_LIMIT + 200 }, () => ({
      type: 'text_delta' as const,
      text: 'x'.repeat(32_000),
    }));
    const big = () => [...huge, { type: 'done' as const, stopReason: 'end_turn' as const }];
    const api = await listen(testApi({ big: [big] }, new MemoryConversationStore()));
    const client = createClient({ url: api.url, token: TEST_TOKEN });
    const { id } = await client.call('startConversation', { body: {} });

    // The stream is opened and left unread while the run makes about 40 MB of entries.
    const response = await client.open('streamConversation', { id, body: {} });

    await client.call('sendPrompt', { id, body: { text: 'big' } });

    await vi.waitFor(
      async () => {
        const { messages } = await client.call('getMessages', { id });

        expect(messages.length).toBeGreaterThanOrEqual(2);
      },
      { timeout: 30_000 },
    );

    const response_seqs: number[] = [];
    let sawDone = false;

    for await (const { entry } of streamEntries(response)) {
      response_seqs.push(entry.seq);
      sawDone ||= entry.kind === 'event' && entry.event.type === 'done';
    }

    // The prompt ran to its end, but this stream was cut before it: no done in it.
    expect(sawDone).toBe(false);

    // The rest of the conversation is on its stream, after the last entry the response gave.
    const rest = await client.open('streamConversation', {
      id,
      body: { replay: true },
      ...(response_seqs.length > 0 && { lastEventId: response_seqs.at(-1) ?? 0 }),
    });
    const restSeqs: number[] = [];

    for await (const { entry } of streamEntries(rest)) {
      restSeqs.push(entry.seq);
      if (entry.kind === 'event' && entry.event.type === 'done') break;
    }

    const all = [...response_seqs, ...restSeqs];

    expect(all.slice(1).every((seq, index) => seq === (all[index] ?? 0) + 1)).toBe(true);
  }, 90_000);
});
