import { describe, expect, it } from 'vitest';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import type { SubscribeFrame } from '@sheavly/protocol/subscription/subscription.types';
import {
  agentOpened,
  agentUpdated,
  channelOf,
  endedAs,
  headAt,
  replayedAt,
} from '../../testing/frames.fake.js';
import { DROP, served } from '../../testing/subscription-server.fake.js';
import type { ServedSubscription } from '../../testing/testing.types.js';
import { subscribeChannels } from '../subscribe.helper.js';

const ID = conversationIdSchema.parse('00000000-0000-4000-8000-0000000000ab');

/** The history of channel `a` as a server sends it from `start`, ended by the marker at `s1`. */
const REPLAY = [
  agentOpened('a'),
  agentUpdated({ name: 'a', n: 1 }),
  replayedAt({ name: 'a', cursor: 's1' }),
];

/** What each reader sees of `REPLAY`, then an entry stored after it and the end. */
const WHOLE = ['opened s0', 'updated s1', 'replayed s1', 'updated s2', 'end'];

/** What the server sends once the replay is over: an entry stored after it, then the end. */
const LIVE = [agentUpdated({ name: 'a', n: 2 }), endedAs({ name: 'a', reason: 'completed' })];

/** What the host sends a client that resumed after a cursor: the entry told in between, the marker that ends that replay, then the end. */
const RESUMED = [
  agentUpdated({ name: 'a', n: 2 }),
  replayedAt({ name: 'a', cursor: 's2' }),
  endedAs({ name: 'a', reason: 'completed' }),
];

/** Follows channel `a` from `from` to its end, and answers every frame the reader sees. */
async function followedA(params: { world: ServedSubscription; from?: string; channel?: string }) {
  const frames = await subscribeChannels({
    client: params.world.client,
    id: ID,
    subscriptions: [{ channel: channelOf(params.channel ?? 'a'), from: params.from ?? 'start' }],
    signal: new AbortController().signal,
  });
  const seen: SubscribeFrame[] = [];

  for await (const frame of frames) seen.push(frame);

  return seen;
}

/** A frame as a test reads it: its type and the cursor it carries, if it has one. */
const brief = (frame: SubscribeFrame) =>
  `${frame.type} ${'cursor' in frame ? frame.cursor : ''}`.trim();

/** What the reader sees of a stream, and what each connection asked for. */
async function readFrom(params: { connections: Parameters<typeof served>[0]['connections'] }) {
  const world = served(params);

  return { seen: (await followedA({ world })).map(brief), asked: world.asked() };
}

describe('subscribeChannels, the end of a replay', () => {
  it('reads the stream with no error, and gives each entry once, the replay then what is live, with the marker between', async () => {
    const { seen, asked } = await readFrom({ connections: [[...REPLAY, ...LIVE]] });

    expect(seen).toEqual(WHOLE);
    expect(asked).toHaveLength(1);
  });

  it('does not move the cursor back or forward: a drop after it resumes after the last entry, and the marker the resumed history ends with is not told again', async () => {
    // The server replays what follows s1, which is nothing, and ends it with a marker.
    const { seen, asked } = await readFrom({
      connections: [
        [...REPLAY, DROP],
        [replayedAt({ name: 'a' }), ...LIVE],
      ],
    });

    expect(seen).toEqual(WHOLE);
    expect(asked[1]).toEqual({ subscriptions: [{ channel: 'a', from: 's1' }] });
  });

  it('tells no marker of a channel asked for at now, not even after a reconnect that replays what was told in between', async () => {
    // The host replays after the cursor the head moved to, and ends that with a marker.
    const world = served({ connections: [[headAt({ name: 'a', cursor: 's1' }), DROP], RESUMED] });

    expect((await followedA({ world, from: 'now' })).map(brief)).toEqual([
      'head s1',
      'updated s2',
      'end',
    ]);
    expect(world.asked()[1]).toEqual({ subscriptions: [{ channel: 'a', from: 's1' }] });
  });

  it('tells exactly one marker of a channel asked for at start across a drop and a reconnect', async () => {
    const { seen } = await readFrom({ connections: [[...REPLAY, DROP], RESUMED] });

    expect(seen.filter((text) => text.startsWith('replayed'))).toEqual(['replayed s1']);
  });

  it('tells no marker of a channel asked for as a snapshot', async () => {
    const world = served({
      connections: [
        [
          replayedAt({ name: 'tree', cursor: 's1' }),
          endedAs({ name: 'tree', reason: 'completed' }),
        ],
      ],
    });

    expect((await followedA({ world, from: 'snapshot', channel: 'tree' })).map(brief)).toEqual([
      'end',
    ]);
  });

  it('tells the marker of a channel with nothing to replay, and goes on asking from where it was first asked', async () => {
    const world = served({
      connections: [
        [replayedAt({ name: 'a' }), DROP],
        [endedAs({ name: 'a', reason: 'completed' })],
      ],
    });

    expect((await followedA({ world, from: 's4' })).map(brief)).toEqual(['replayed', 'end']);
    expect(world.asked()[1]).toEqual({ subscriptions: [{ channel: 'a', from: 's4' }] });
  });

  it('tells the marker of the connection that completes the replay, when the first dropped before it', async () => {
    const { seen, asked } = await readFrom({
      connections: [
        [REPLAY[0], DROP],
        [...REPLAY.slice(1), endedAs({ name: 'a', reason: 'completed' })],
      ].map((frames) => frames.filter((frame) => frame !== undefined)),
    });

    expect(seen).toEqual(['opened s0', 'updated s1', 'replayed s1', 'end']);
    expect(asked[1]).toEqual({ subscriptions: [{ channel: 'a', from: 's0' }] });
  });
});
