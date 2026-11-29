import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MAX_CHANNEL_ENTRY_CHARS,
  RUN_START_CAUSES,
} from '@sheavly/protocol/channel/channel.constants';
import { isWellFormedChannelLog } from '@sheavly/protocol/channel/channel.utils';
import { channelEntrySchema } from '@sheavly/protocol/channel/channel.validator';
import { agentEventSchema } from '@sheavly/protocol/event/event.validator';
import { callIdSchema, messageIdSchema } from '@sheavly/protocol/message/message.validator';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import { MAX_QUEUED_LINE_CHARS } from '@sheavly/protocol/server/server.constants';
import { useFixedClock } from '@sheavly/testing/clock/fixed-clock.fake';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import { messageCompleted } from '../../testing/item-events.fake.js';
import { publishItem } from '../../testing/item-world.fake.js';
import { readChannel, shapeOf } from '../../testing/stored-channels.fake.js';
import { conversation, conversationId, entriesOf } from '../../testing/stored-conversation.fake.js';

const MESSAGE = messageIdSchema.parse('00000000-0000-4000-8000-000000000001');
const OTHER = messageIdSchema.parse('00000000-0000-4000-8000-000000000002');
const CALL = callIdSchema.parse('call_1');

useFixedClock();
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const world = (store?: MemoryConversationStore) => {
  const made = conversation(store ? { store } : {});

  return { ...made, node: made.nodeOf(made.main.id) };
};

type World = ReturnType<typeof world>;

/** Publishes a loop event of the main session, parsed with the protocol's schema first. */
function publish(params: { world: World; seq: number; body: object }) {
  const { world: made, seq, body } = params;

  made.sessions.publish({
    sessionId: made.main.id,
    event: agentEventSchema.parse({ seq, ...body }),
  });
}

/** The main agent completes a reply of `text`: the item `n`. */
const reply = (params: { world: World; n: number; text: string }) => {
  publishItem({ world: params.world, event: messageCompleted(params.n, params.text) });
};

describe('where a run starts on an agent’s channel', () => {
  it('is stored in order with the run’s events, numbered after the entries before it', async () => {
    const made = world();

    made.writer.noteRunStarted({
      node: made.node,
      cause: 'prompt',
      messageId: MESSAGE,
      text: 'Inspect the project',
    });
    publish({ world: made, seq: 0, body: { type: 'usage', usage: { tokens: null } } });
    reply({ world: made, n: 1, text: 'done' });

    const entries = await entriesOf({ world: made, channel: made.node });

    expect(shapeOf(entries)).toEqual(['opened s0', 'run_started s1', 'event s2', 'item s3']);
    expect(entries[1]).toMatchObject({
      channel: made.node,
      cause: 'prompt',
      messageId: MESSAGE,
      text: 'Inspect the project',
    });
  });

  it('is numbered with the node’s own updates: each takes the next place', async () => {
    const made = world();

    made.sessions.idle({ id: made.main.id, outcome: 'completed' });
    made.sessions.resume(made.main.id);
    made.writer.noteRunStarted({ node: made.node, cause: 'wake', messageId: MESSAGE });
    reply({ world: made, n: 1, text: 'notice' });

    expect(shapeOf(await entriesOf({ world: made, channel: made.node }))).toEqual([
      'opened s0',
      'updated s1',
      'updated s2',
      'run_started s3',
      'item s4',
    ]);
  });

  it('comes after the reply of the run before it, and before the reply of the run it starts', async () => {
    const made = world();

    reply({ world: made, n: 1, text: 'the last words' });
    made.writer.noteRunStarted({ node: made.node, cause: 'wake', messageId: OTHER });
    reply({ world: made, n: 2, text: 'a new run' });

    const entries = await entriesOf({ world: made, channel: made.node });

    expect(shapeOf(entries)).toEqual(['opened s0', 'item s1', 'run_started s2', 'item s3']);
    expect(entries[1]).toMatchObject({ item: { kind: 'message', text: 'the last words' } });
    expect(entries[3]).toMatchObject({ item: { kind: 'message', text: 'a new run' } });
  });

  it.each(RUN_START_CAUSES)('is an entry the protocol serves, for a %s', async (cause) => {
    const made = world();

    made.writer.noteRunStarted({
      node: made.node,
      cause,
      messageId: MESSAGE,
      ...(cause === 'prompt' && { text: 'go' }),
    });

    const entries = await entriesOf({ world: made, channel: made.node });

    expect(entries.map((entry) => channelEntrySchema.safeParse(entry).success)).toEqual([
      true,
      true,
    ]);
  });

  it('has no text for a wake', async () => {
    const made = world();

    made.writer.noteRunStarted({ node: made.node, cause: 'wake', messageId: MESSAGE });

    const entries = await entriesOf({ world: made, channel: made.node });

    expect(entries[1]).toMatchObject({ cause: 'wake', messageId: MESSAGE });
    expect(entries[1]).not.toHaveProperty('text');
  });

  it('is read back from the store with the rest of the channel, as a reopened conversation reads it', async () => {
    const made = world();

    made.writer.noteRunStarted({
      node: made.node,
      cause: 'prompt',
      messageId: MESSAGE,
      text: 'hi',
    });
    reply({ world: made, n: 1, text: 'hello' });
    made.sessions.end({ id: made.main.id, state: 'completed' });
    await made.writer.flush();

    const read = await readChannel({ store: made.store, id: conversationId, channel: made.node });

    expect(shapeOf(read)).toEqual(['opened s0', 'run_started s1', 'item s2', 'closed s3']);
    expect(isWellFormedChannelLog(read)).toBe(true);
    expect(read.every((entry) => channelEntrySchema.safeParse(entry).success)).toBe(true);
    expect(read[1]).toMatchObject({ cause: 'prompt', messageId: MESSAGE, text: 'hi' });
  });
});

describe('the text of a prompt on its run’s start', () => {
  const textOf = async (text: string) => {
    const made = world();

    made.writer.noteRunStarted({ node: made.node, cause: 'prompt', messageId: MESSAGE, text });

    return (await entriesOf({ world: made, channel: made.node }))[1];
  };

  it('is kept whole up to a queued line’s length', async () => {
    const text = 'x'.repeat(MAX_QUEUED_LINE_CHARS);

    expect(await textOf(text)).toMatchObject({ text });
  });

  it('is cut to a queued line’s length, as the tree channel’s prompt_started is', async () => {
    const entry = await textOf('y'.repeat(MAX_QUEUED_LINE_CHARS + 500));

    expect(entry).toMatchObject({ text: 'y'.repeat(MAX_QUEUED_LINE_CHARS) });
  });

  it('is never cut inside a character of two units', async () => {
    const entry = await textOf(`${'a'.repeat(MAX_QUEUED_LINE_CHARS - 1)}😀`);

    expect(entry).toMatchObject({ text: 'a'.repeat(MAX_QUEUED_LINE_CHARS - 1) });
  });

  it('is shortened until the entry fits what a store keeps, when its characters cost more as JSON', async () => {
    // Control characters are six characters each as JSON: 20,000 of them would not fit.
    const entry = await textOf('\u0001'.repeat(MAX_QUEUED_LINE_CHARS));

    expect(JSON.stringify(entry).length).toBeLessThanOrEqual(MAX_CHANNEL_ENTRY_CHARS);
    expect(entry?.text).toBeTypeOf('string');
    expect(channelEntrySchema.safeParse(entry).success).toBe(true);
  });
});

describe('a node that takes no run start', () => {
  it('is one with no channel: nothing is stored and nothing throws', async () => {
    const made = world();

    made.writer.noteRunStarted({
      node: nodeIdSchema.parse('no-such-node'),
      cause: 'wake',
      messageId: MESSAGE,
    });

    expect(shapeOf(await entriesOf({ world: made, channel: made.node }))).toEqual(['opened s0']);
    expect(made.failures).toEqual([]);
  });

  it('is one whose channel closed: it takes nothing after its close', async () => {
    const made = world();
    const child = made.sessions.startChild({
      parentId: made.main.id,
      startedByCall: CALL,
      title: 'Reader',
    });
    const channel = made.nodeOf(child.id);

    made.sessions.end({ id: child.id, state: 'completed' });
    await entriesOf({ world: made, channel });
    made.writer.noteRunStarted({ node: channel, cause: 'wake', messageId: MESSAGE });

    expect(shapeOf(await entriesOf({ world: made, channel }))).toEqual(['opened s0', 'closed s1']);
    expect(made.failures).toEqual([]);
  });

  it('is one whose channel failed: it takes nothing and is not told of again', async () => {
    const store = new MemoryConversationStore();
    const made = world(store);

    await made.writer.flush();
    store.failWith(new Error('disk gone'));
    made.sessions.idle({ id: made.main.id, outcome: 'completed' });
    await made.writer.flush();
    store.failWith(undefined);
    made.writer.noteRunStarted({ node: made.node, cause: 'wake', messageId: MESSAGE });

    expect(shapeOf(await entriesOf({ world: made, channel: made.node }))).toEqual(['opened s0']);
    expect(made.failures).toHaveLength(1);
  });
});
