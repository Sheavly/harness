import { ZodError } from 'zod';
import { describe, expect, it } from 'vitest';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import type { SubscribeFrame } from '@sheavly/protocol/subscription/subscription.types';
import { StreamLostError } from '../../errors/client.errors.js';
import { channelOf } from '../../testing/frames.fake.js';
import { createClient } from '../client.helper.js';
import { subscribeChannels } from '../subscribe.helper.js';

const ID = conversationIdSchema.parse('00000000-0000-4000-8000-0000000000ab');

const NODE = { kind: 'agent', id: 'a', title: 'a', state: 'running', startedAt: 1 };

/** A tree entry as the wire carries it (not parsed): number `n`, its `type` and what else it holds. */
const entry = (params: { n: number; type: string; fields?: object }) => ({
  channel: 'tree',
  cursor: `s${String(params.n)}`,
  at: params.n,
  type: params.type,
  ...params.fields,
});

/** What a server writes for one frame. */
const sse = (frame: unknown) => `event: entry\ndata: ${JSON.stringify(frame)}\n\n`;

const OPENED = entry({ n: 0, type: 'opened' });
const NODE_OPENED = entry({ n: 1, type: 'node_opened', fields: { node: NODE } });
const FUTURE = entry({ n: 2, type: 'a_type_added_later', fields: { anything: [1, 2] } });
const NODE_CLOSED = entry({
  n: 3,
  type: 'node_closed',
  fields: { node: { ...NODE, state: 'completed', endedAt: 2, lastOutcome: 'completed' } },
});
const END = { type: 'end', channel: 'tree', reason: 'completed' };

/** A client whose server answers every request with the next of `bodies` (the SSE text it sends). */
function serving(bodies: string[]) {
  let requests = 0;
  const fetch = () => {
    const body = bodies[Math.min(requests, bodies.length - 1)] ?? '';

    requests += 1;

    return Promise.resolve(
      new Response(body, { headers: { 'content-type': 'text/event-stream' } }),
    );
  };
  const client = createClient({
    url: 'http://backend.test',
    token: 't',
    fetch,
    reconnect: { wait: () => Promise.resolve(), attempts: 2 },
  });

  return { client, requests: () => requests };
}

/** Follows the tree channel from its start and returns the frames up to the end, or what it threw. */
async function followsTree(client: ReturnType<typeof createClient>) {
  const frames = await subscribeChannels({
    client,
    id: ID,
    subscriptions: [{ channel: channelOf('tree'), from: 'start' }],
    signal: new AbortController().signal,
  });
  const seen: SubscribeFrame[] = [];

  for await (const frame of frames) seen.push(frame);

  return seen;
}

const typesOf = (frames: SubscribeFrame[]) => frames.map(({ type }) => type);

describe('subscribeChannels, a frame of a type it does not know', () => {
  it('skips an entry of an unknown type between two known ones and goes on with both, in order', async () => {
    const { client, requests } = serving([
      [OPENED, NODE_OPENED, FUTURE, NODE_CLOSED, END].map(sse).join(''),
    ]);

    expect(typesOf(await followsTree(client))).toEqual([
      'opened',
      'node_opened',
      'node_closed',
      'end',
    ]);
    expect(requests()).toBe(1);
  });

  it('does not keep the cursor of a skipped entry: a reconnect asks after the last one delivered', async () => {
    const asked: unknown[] = [];
    const bodies = [[OPENED, FUTURE].map(sse).join(''), [NODE_OPENED, END].map(sse).join('')];
    let requests = 0;
    const fetch = (_url: unknown, init?: { body?: unknown }) => {
      asked.push(typeof init?.body === 'string' ? JSON.parse(init.body) : undefined);

      return Promise.resolve(
        new Response(bodies[requests++] ?? '', {
          headers: { 'content-type': 'text/event-stream' },
        }),
      );
    };
    const client = createClient({
      url: 'http://backend.test',
      token: 't',
      fetch,
      reconnect: { wait: () => Promise.resolve(), attempts: 2 },
    });

    expect(typesOf(await followsTree(client))).toEqual(['opened', 'node_opened', 'end']);
    expect(asked[1]).toMatchObject({ subscriptions: [{ channel: 'tree', from: 's0' }] });
  });

  it('is not made to reconnect for ever by it: a stream of nothing else gives up with StreamLostError', async () => {
    const { client, requests } = serving([sse(FUTURE)]);

    await expect(followsTree(client)).rejects.toBeInstanceOf(StreamLostError);
    // The first connection, then the two attempts: a skipped frame is no progress.
    expect(requests()).toBe(3);
  });
});

describe('subscribeChannels, a frame that is wrong', () => {
  it('still throws for an entry of a known type with a field missing, and does not ask again', async () => {
    const withoutNode = entry({ n: 1, type: 'node_closed' });
    const { client, requests } = serving([[OPENED, withoutNode].map(sse).join('')]);

    await expect(followsTree(client)).rejects.toBeInstanceOf(ZodError);
    expect(requests()).toBe(1);
  });

  it('still throws for a frame that is not a JSON object', async () => {
    for (const frame of [42, 'node_closed', null, ['type']]) {
      const { client, requests } = serving([sse(frame)]);

      await expect(followsTree(client)).rejects.toBeInstanceOf(ZodError);
      expect(requests()).toBe(1);
    }
  });

  it('still throws for a frame whose type is not a string', async () => {
    const { client } = serving([sse({ type: 7, channel: 'tree' })]);

    await expect(followsTree(client)).rejects.toBeInstanceOf(ZodError);
  });

  it('still throws for an extension entry that is malformed, which is not an unknown type', async () => {
    const { client } = serving([sse({ channel: 'a', cursor: 's1', at: 1, type: 'ext.thing' })]);

    await expect(followsTree(client)).rejects.toBeInstanceOf(ZodError);
  });
});
