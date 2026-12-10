import { describe, expect, it } from 'vitest';
import { readChannel } from '@sheavly/runtime/testing/stored-channels.fake';
import { isConversationChannel } from '@sheavly/protocol/channel/channel.utils';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import type { SubscribeFrame } from '@sheavly/protocol/subscription/subscription.types';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import { ConversationsError } from '../../errors/conversations.errors.js';
import { SubscriptionError } from '../../errors/subscription.errors.js';
import type { Subscription } from '../../subscriptions/subscription.service.js';
import {
  MAX_SUBSCRIPTION_CONNECTIONS,
  NO_SUCH_CHANNEL,
} from '../../subscriptions/subscriptions.constants.js';
import { say, scriptedConversations } from '../../testing/conversations.fake.js';
import { startSecondAgent } from '../../testing/second-agent.fake.js';
import { ranOnePrompt, reopenedAndRan } from '../../testing/stored-conversation.fake.js';
import { refusalOf, requestOf, tag, take } from '../../testing/subscription-world.fake.js';
import type { Conversations } from '../conversations.service.js';

/** Asks for `from` once more than a conversation may hold connections, and gives each refusal. */
async function refusedOften(params: {
  conversations: Conversations;
  id: ConversationId;
  channel: string;
  from: string;
}) {
  const refusals: unknown[] = [];

  for (let attempt = 0; attempt <= MAX_SUBSCRIPTION_CONNECTIONS; attempt += 1) {
    const request = requestOf(params.channel, params.from);

    refusals.push(await refusalOf(params.conversations.subscribe({ id: params.id, request })));
  }

  return refusals;
}

/** Takes every place a conversation has to give, each a subscription at now, and gives them. */
async function fillPlaces(params: {
  conversations: Conversations;
  id: ConversationId;
  channel: string;
}) {
  const held: Subscription[] = [];

  for (let count = 0; count < MAX_SUBSCRIPTION_CONNECTIONS; count += 1) {
    const request = requestOf(params.channel, 'now');

    held.push(await params.conversations.subscribe({ id: params.id, request }));
  }

  return held;
}

/** Every frame until the subscription ends. */
async function drain(subscription: Subscription) {
  const all: SubscribeFrame[] = [];

  for await (const frame of subscription.frames()) all.push(frame);

  return all;
}

/**
 * A kept conversation that ran a prompt, and the name of its main agent's channel. `store` and
 * `conversations` are the ones it lives in, so another conversation can be started beside it.
 */
async function stored() {
  const store = new MemoryConversationStore();
  const { id, conversations } = await ranOnePrompt(store);

  await conversations.get(id).harness.nodeChannels?.flush();

  const [channel = ''] = await nodeChannelsOf({ store, id });

  return { store, id, conversations, channel };
}

/** A conversation's node channels: every stored channel but the conversation's own. */
async function nodeChannelsOf(params: { store: MemoryConversationStore; id: ConversationId }) {
  return (await params.store.channels(params.id)).filter((name) => !isConversationChannel(name));
}

/** A kept conversation closed while a subscription to its main channel had read nothing yet. */
async function closedWhileSubscribed() {
  const world = await stored();
  const { store, id, conversations, channel } = world;
  const subscription = await conversations.subscribe({ id, request: requestOf(channel) });

  await conversations.close(id);

  return {
    ...world,
    heard: await drain(subscription),
    entries: await readChannel({ store, id, channel }),
  };
}

describe('subscribing to a conversation’s channels', () => {
  it('serves what is stored, and ends as completed, at the newest cursor, when the conversation closes: the main agent’s channel is left open for a reopen', async () => {
    const { entries, heard } = await closedWhileSubscribed();
    const newest = entries.at(-1)?.cursor;

    expect(entries.at(-1)?.type).not.toBe('closed');
    expect(heard.map(tag)).toEqual([
      ...entries.map((each) => `${each.type} ${each.cursor}`),
      `replayed ${newest ?? '-'}`,
      'end:completed',
    ]);
    expect(heard.at(-1)).toMatchObject({ type: 'end', reason: 'completed', cursor: newest });
  });

  it('lets a client that was ended by a close resume from its end cursor once the conversation is reopened, and get what follows with no gap and no repeat', async () => {
    const { store, id, channel, entries: before, heard } = await closedWhileSubscribed();
    const ended = heard.at(-1);
    const cursor = ended && 'cursor' in ended ? ended.cursor : undefined;

    expect(cursor).toBe(before.at(-1)?.cursor);

    // The conversation is reopened by another host and runs another prompt in the same channel.
    const second = await reopenedAndRan({ store, id, reply: 'two' });
    const all = await readChannel({ store, id, channel });
    const after = all.slice(before.length);
    const resumed = await second.conversations.subscribe({
      id,
      request: requestOf(channel, cursor ?? 'start'),
    });
    const frames = await take(resumed.frames(), after.length + 1);

    resumed.close();

    // Each entry after the cursor once, in order, the cursors continuing the numbering.
    expect(after.length).toBeGreaterThan(0);
    expect(all.map((entry) => entry.cursor)).toEqual(
      all.map((_entry, index) => `s${String(index)}`),
    );
    expect(frames.slice(0, -1).map(tag)).toEqual(
      after.map((entry) => `${entry.type} ${entry.cursor}`),
    );
    expect(frames.at(-1)).toMatchObject({ type: 'replayed', cursor: all.at(-1)?.cursor });
  });

  it('says a conversation that has closed is not found', async () => {
    const { id, conversations, channel } = await stored();

    await conversations.close(id);

    expect(
      await refusalOf(conversations.subscribe({ id, request: requestOf(channel) })),
    ).toMatchObject({ reason: 'not_found' });
  });

  it('says a conversation that never was is not found', async () => {
    const { conversations, channel } = await stored();
    const never = conversationIdSchema.parse('00000000-0000-4000-8000-000000000000');
    const refusal = await refusalOf(
      conversations.subscribe({ id: never, request: requestOf(channel) }),
    );

    expect(refusal).toBeInstanceOf(ConversationsError);
    expect(refusal).toMatchObject({ reason: 'not_found' });
  });
});

describe('a channel the conversation does not have', () => {
  it('is told the same whether it is another conversation’s or unknown', async () => {
    const { store, id, conversations } = await stored();
    const other = await conversations.start();

    // Ids are numbered in each conversation: the other's channel is one this conversation does
    // not have when its number is past this one's, so give the other a second agent.
    await startSecondAgent(conversations.get(other).harness);

    const mine = await nodeChannelsOf({ store, id });
    const foreign = (await nodeChannelsOf({ store, id: other })).find(
      (name) => !mine.includes(name),
    );

    expect(foreign).toBeDefined();

    for (const name of [foreign ?? '', 'no-such-node']) {
      const refusal = await refusalOf(conversations.subscribe({ id, request: requestOf(name) }));

      expect(refusal).toBeInstanceOf(ConversationsError);
      expect(refusal).toMatchObject({ reason: 'not_found', message: NO_SUCH_CHANNEL });
    }
  });

  it('is not found for a host that keeps nothing, whatever the name', async () => {
    const { conversations } = scriptedConversations({ replies: [say('one')] });
    const id = await conversations.start();
    const refusal = await refusalOf(conversations.subscribe({ id, request: requestOf('node-1') }));

    expect(refusal).toMatchObject({ reason: 'not_found', message: NO_SUCH_CHANNEL });
  });
});

describe('a request the conversation cannot serve', () => {
  it.each([
    ['a tail over what a numbered channel allows', 'tail:1001', 'bad_request'],
    ['a byte cursor on a numbered channel', 'b3', 'bad_request'],
    ['a cursor the channel does not hold', 's999', 'cursor_out_of_range'],
  ])('refuses %s as %s', async (_name, from, reason) => {
    const { id, conversations, channel } = await stored();
    const refusal = await refusalOf(
      conversations.subscribe({ id, request: requestOf(channel, from) }),
    );

    expect(refusal).toBeInstanceOf(SubscriptionError);
    expect(refusal).toMatchObject({ reason });
  });

  it('is held to the contract’s bounds even when it was built by hand, and takes no connection', async () => {
    const { id, conversations, channel } = await stored();
    const request = requestOf(channel);
    // The schema refuses a channel twice, and a tail of nothing: a caller that skipped it is refused here.
    const twice = { subscriptions: [...request.subscriptions, ...request.subscriptions] };
    const nothing = {
      subscriptions: [{ channel: requestOf(channel).subscriptions[0]!.channel, from: 'tail:0' }],
    };

    for (const refused of [twice, nothing]) {
      for (let attempt = 0; attempt <= MAX_SUBSCRIPTION_CONNECTIONS; attempt += 1) {
        await expect(conversations.subscribe({ id, request: refused })).rejects.toThrow();
      }
    }

    // None of them took a place: the conversation still serves a whole bound of them.
    for (const subscription of await fillPlaces({ conversations, id, channel })) {
      subscription.close();
    }
  });

  it('is stopped, and takes no connection, when the client has already gone', async () => {
    const { id, conversations, channel } = await stored();
    const leaving = AbortSignal.abort();

    for (let attempt = 0; attempt <= MAX_SUBSCRIPTION_CONNECTIONS; attempt += 1) {
      const refusal = await refusalOf(
        conversations.subscribe({ id, request: requestOf(channel), signal: leaving }),
      );

      expect(refusal).toMatchObject({ name: 'AbortError' });
    }

    for (const subscription of await fillPlaces({ conversations, id, channel })) {
      subscription.close();
    }
  });

  it('is refused for what it is when another subscription is open, and takes no connection', async () => {
    const { id, conversations, channel } = await stored();
    const open = await conversations.subscribe({ id, request: requestOf(channel, 'now') });

    // Refused while the history is read, which is after the subscription began to open.
    for (const refusal of await refusedOften({ conversations, id, channel, from: 's999' })) {
      expect(refusal).toBeInstanceOf(SubscriptionError);
      expect(refusal).toMatchObject({ reason: 'cursor_out_of_range' });
    }

    open.close();
  });
});

describe('the connections a conversation serves', () => {
  it('are bounded, and a request that is refused never takes one', async () => {
    const { id, conversations, channel } = await stored();
    const subscribe = () => conversations.subscribe({ id, request: requestOf(channel, 'now') });

    // Refused requests hold nothing, however many there are.
    for (const refusal of await refusedOften({ conversations, id, channel, from: 'tail:1001' })) {
      expect(refusal).toMatchObject({ reason: 'bad_request' });
    }

    const held = await fillPlaces({ conversations, id, channel });

    expect(await refusalOf(subscribe())).toMatchObject({ reason: 'too_many_subscriptions' });

    // One ends, and its place is free again, for one.
    held.pop()?.close();
    held.push(await subscribe());

    expect(await refusalOf(subscribe())).toMatchObject({ reason: 'too_many_subscriptions' });

    for (const subscription of held) subscription.close();

    expect(await refusalOf(subscribe())).toBeUndefined();
  });

  it('are counted for each conversation, not for the host', async () => {
    const { store, id, conversations, channel } = await stored();
    const other = await conversations.start();

    await conversations.get(other).harness.nodeChannels?.flush();

    const [otherChannel = ''] = await nodeChannelsOf({ store, id: other });
    const held = await fillPlaces({ conversations, id, channel });

    expect(
      await refusalOf(conversations.subscribe({ id, request: requestOf(channel, 'now') })),
    ).toMatchObject({ reason: 'too_many_subscriptions' });

    const beside = await conversations.subscribe({
      id: other,
      request: requestOf(otherChannel, 'now'),
    });

    beside.close();

    for (const subscription of held) subscription.close();
  });
});

describe('a page of earlier history', () => {
  it('takes one of the conversation’s connections while it reads, and never keeps it', async () => {
    const { id, conversations, channel } = await stored();
    const named = (name: string) => requestOf(name).subscriptions[0]!.channel;
    const page = (params: { channel?: string; before: string; signal?: AbortSignal }) =>
      conversations.historyPage({
        id,
        query: { channel: named(params.channel ?? channel), before: params.before, limit: 5 },
        ...(params.signal && { signal: params.signal }),
      });

    // With every place taken there is none for a page, which is refused as a subscription is.
    const held = await fillPlaces({ conversations, id, channel });

    expect(await refusalOf(page({ before: 's2' }))).toMatchObject({
      reason: 'too_many_subscriptions',
    });

    for (const subscription of held) subscription.close();

    // A page that is read, one that has nothing before it, one for a cursor that is none, one for a
    // channel that is not there and one whose client has left: each more often than there are places.
    const ways = [
      () => page({ before: 's2' }),
      () => page({ before: 's0' }),
      () => page({ before: 's999' }),
      () => page({ channel: 'no-such-node', before: 's2' }),
      () => page({ before: 's2', signal: AbortSignal.abort() }),
    ];

    for (const way of ways) {
      for (let attempt = 0; attempt <= MAX_SUBSCRIPTION_CONNECTIONS; attempt += 1) {
        await refusalOf(way());
      }
    }

    // None kept its place: the conversation still serves a whole bound of connections.
    for (const subscription of await fillPlaces({ conversations, id, channel })) {
      subscription.close();
    }
  });
});
