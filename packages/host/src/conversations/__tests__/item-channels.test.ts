import { describe, expect, it } from 'vitest';
import type { Provider } from '@sheavly/core/provider/provider.types';
import type { ChannelEntry } from '@sheavly/core/store/store.types';
import { ITEM_CHANNEL_FORMAT } from '@sheavly/protocol/channel/channel.constants';
import { nodeItemSchema } from '@sheavly/protocol/channel/item-entry.validator';
import { isConversationChannel } from '@sheavly/protocol/channel/channel.utils';
import { readChannel } from '@sheavly/runtime/testing/stored-channels.fake';
import { collect } from '@sheavly/testing/fetch/fake-fetch.fake';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import { until } from '@sheavly/testing/wait/until.fake';
import { framesUntil, heardFrom } from '../../testing/channel-frames.fake.js';
import { say, scriptedConversations } from '../../testing/conversations.fake.js';
import { mainChannelOf, outlineOf } from '../../testing/main-channel.fake.js';
import { shown } from '../../testing/live-frames.fake.js';

/** A model that says `Hello `, waits for `release`, and then says `world`: a reply in progress. */
const pausedReply = (release: Promise<undefined>): Provider => ({
  async *stream() {
    yield { type: 'text_delta', text: 'Hello ' };
    await release;
    yield { type: 'text_delta', text: 'world' };
    yield { type: 'done', stopReason: 'end_turn' };
  },
});

/** The outline of a channel without the node's own changes, which are not the run's. */
const runOf = (entries: Parameters<typeof outlineOf>[0]) =>
  outlineOf(entries).filter((line) => line !== 'updated');

/**
 * What the release before items kept: the channels' `opened` entries name no form and a reply is a
 * text event, not an item. A store that rewrites what the writer appends is the data that release
 * left, for a conversation a newer one reopens.
 */
class EarlierFormStore extends MemoryConversationStore {
  /** Whether the release writing now is the earlier one; a test turns it off when the new one starts. */
  earlier = true;

  override channel(params: Parameters<MemoryConversationStore['channel']>[0]) {
    const log = super.channel(params);

    return {
      append: (entry: ChannelEntry) => log.append(this.earlier ? earlierFormOf(entry) : entry),
      read: (from?: Parameters<typeof log.read>[0]) => log.read(from),
      head: () => log.head(),
    };
  }
}

function earlierFormOf(entry: ChannelEntry): ChannelEntry {
  if (entry.type === 'opened') {
    const { format: _format, ...earlier } = entry;

    return earlier;
  }

  if (entry.type !== 'item') return entry;

  const { channel, cursor, at, item } = nodeItemSchema.parse(entry);

  if (item.kind !== 'message') throw new Error('the stand-in release stores only replies');

  return {
    channel,
    cursor,
    at,
    type: 'event',
    event: { seq: 0, type: 'text_delta', text: item.text },
  };
}

describe('the channel of a conversation run through the host', () => {
  it('holds the run as opened with its form, the run’s start, the reply as an item, the call’s usage and end, done, and closed', async () => {
    const store = new MemoryConversationStore();
    const { conversations } = scriptedConversations({ store, replies: [say('one')] });
    const id = await conversations.start();
    const { harness } = conversations.get(id);

    await collect((await conversations.send({ id, prompt: { text: 'first' } })).events);

    const channel = harness.sessions.nodeIdOf(harness.mainSession.id) ?? '';
    const before = await mainChannelOf({ store, id, harness });

    await conversations.close(id);

    const entries = await readChannel({ store, id, channel });

    expect(runOf(before)).toEqual([
      'opened',
      'run_started:prompt',
      'item:message',
      'event:usage',
      'event:turn_end',
      'event:done',
    ]);
    expect(entries[0]).toMatchObject({ type: 'opened', format: ITEM_CHANNEL_FORMAT });
    expect(entries.find((entry) => entry.type === 'item')).toMatchObject({
      item: { kind: 'message', text: 'one', reason: 'completed' },
    });
    expect(entries.at(-1)).toMatchObject({ type: 'closed', state: 'completed' });
  });
});

describe('a subscription to that channel', () => {
  /** What a subscription from `from` sends of conversation `id`'s main channel, closing it after. */
  async function framesOfRun(params: { prompts: number; from: string }) {
    const store = new MemoryConversationStore();
    const { conversations } = scriptedConversations({
      store,
      replies: ['one', 'two'].map((text) => say(text)),
    });
    const id = await conversations.start();
    const { harness } = conversations.get(id);

    for (let turn = 0; turn < params.prompts; turn += 1) {
      await collect((await conversations.send({ id, prompt: { text: 'go' } })).events);
    }

    await harness.nodeChannels?.flush();

    const channel = harness.sessions.nodeIdOf(harness.mainSession.id) ?? '';

    return heardFrom({ conversations, id, channel, from: params.from });
  }

  it('from the start gets the items as entries, and no text event for the reply', async () => {
    const frames = await framesOfRun({ prompts: 2, from: 'start' });
    const items = frames.filter((frame) => frame.type === 'item');

    expect(items.map((frame) => nodeItemSchema.parse(frame).item)).toMatchObject([
      { kind: 'message', text: 'one' },
      { kind: 'message', text: 'two' },
    ]);
    expect(
      frames.some((frame) => frame.type === 'event' && frame.event.type === 'text_delta'),
    ).toBe(false);
    // The run's other events are there as events, and a completed item is not a live frame.
    expect(frames.some((frame) => frame.type === 'event' && frame.event.type === 'done')).toBe(
      true,
    );
    expect(frames.some((frame) => frame.type === 'live')).toBe(false);
    expect(frames.at(-1)).toMatchObject({ type: 'end', reason: 'completed' });
  });

  it('that joins in the middle of a reply is told what was said so far, and the whole reply as the stored item', async () => {
    const release = Promise.withResolvers<undefined>();
    const store = new MemoryConversationStore();
    const { conversations } = scriptedConversations({
      store,
      replies: [],
      provider: pausedReply(release.promise),
    });
    const id = await conversations.start();
    const { harness } = conversations.get(id);
    const channel = harness.sessions.nodeIdOf(harness.mainSession.id) ?? '';

    await conversations.submit({ id, prompt: { text: 'go' } });
    await until(() => (harness.nodeChannels?.openItems(channel).length ?? 0) > 0);
    // Let the window with the text so far be told, so the snapshot holds it.
    await harness.nodeChannels?.flush();

    const frames = await framesUntil({
      conversations,
      id,
      channel,
      from: 'start',
      last: (frame) => {
        // The snapshot has come: the paused model goes on and finishes the reply.
        if (frame.type === 'live' && frame.event.type === 'item_delta') release.resolve(undefined);

        return frame.type === 'item';
      },
    });
    const lines = shown(frames);

    // The history, then the item in progress as a snapshot, then the stored item that ends it.
    expect(lines[0]).toBe('opened s0');
    expect(lines.filter((line) => line.startsWith('live start message'))).toHaveLength(1);
    expect(
      frames.find((frame) => frame.type === 'live' && frame.event.type === 'item_delta'),
    ).toMatchObject({
      event: { offset: 0, text: 'Hello ' },
    });
    expect(frames.at(-1)).toMatchObject({ type: 'item', item: { text: 'Hello world' } });
    expect(
      frames.some((frame) => frame.type === 'event' && frame.event.type === 'text_delta'),
    ).toBe(false);
  });
});

describe('a conversation reopened after the release before items', () => {
  /** A conversation that ran a prompt in the earlier form, its process gone, then reopened and run again. */
  async function reopenedConversation() {
    const store = new EarlierFormStore();
    const first = scriptedConversations({ store, replies: [say('one')] });
    const id = await first.conversations.start();

    await collect((await first.conversations.send({ id, prompt: { text: 'first' } })).events);
    await first.conversations.get(id).harness.nodeChannels?.flush();

    // A new host on the same store, this release: the first process never closed anything.
    store.earlier = false;

    const second = scriptedConversations({ store, replies: [say('two')] });

    await second.conversations.reopen(id);
    await collect((await second.conversations.send({ id, prompt: { text: 'again' } })).events);
    await second.conversations.get(id).harness.nodeChannels?.flush();

    const [old = '', fresh = ''] = (await store.channels(id)).filter(
      (name) => !isConversationChannel(name),
    );

    return { store, id, old, fresh, conversations: second.conversations };
  }

  it('goes on in a new channel in the item form, and leaves the old one as it was written', async () => {
    const { store, id, old, fresh } = await reopenedConversation();
    const earlier = await readChannel({ store, id, channel: old });
    const current = await readChannel({ store, id, channel: fresh });

    expect(earlier[0]).toMatchObject({ type: 'opened' });
    expect(earlier[0]).not.toHaveProperty('format');
    expect(earlier.map((entry) => entry.type)).toContain('event');
    // The repair closed it as lost, the only thing the new release added.
    expect(earlier.at(-1)).toMatchObject({ type: 'closed', state: 'lost' });
    expect(current[0]).toMatchObject({ type: 'opened', format: ITEM_CHANNEL_FORMAT });
    expect(current.find((entry) => entry.type === 'item')).toMatchObject({
      item: { kind: 'message', text: 'two' },
    });
  });

  it('serves the old channel in the earlier form and the new one in the item form', async () => {
    const { id, old, fresh, conversations } = await reopenedConversation();
    const earlier = await framesUntil({ conversations, id, channel: old, from: 'start' });
    const current = await framesUntil({
      conversations,
      id,
      channel: fresh,
      from: 'start',
      last: (frame) => frame.type === 'item',
    });

    expect(
      earlier.some((frame) => frame.type === 'event' && frame.event.type === 'text_delta'),
    ).toBe(true);
    expect(earlier.some((frame) => frame.type === 'item')).toBe(false);
    expect(earlier.at(-1)).toMatchObject({ type: 'end', reason: 'completed' });
    expect(current.at(-1)).toMatchObject({ type: 'item', item: { kind: 'message', text: 'two' } });
  });
});
