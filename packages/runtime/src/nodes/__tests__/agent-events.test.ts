import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { channelEntrySchema } from '@sheavly/protocol/channel/channel.validator';
import { agentEventSchema } from '@sheavly/protocol/event/event.validator';
import { callIdSchema, messageIdSchema } from '@sheavly/protocol/message/message.validator';
import type { SessionId } from '@sheavly/protocol/session/session.types';
import { useFixedClock } from '@sheavly/testing/clock/fixed-clock.fake';
import {
  completedEvent,
  messageCompleted,
  reasoningItemOf,
} from '../../testing/item-events.fake.js';
import { publishItem } from '../../testing/item-world.fake.js';
import { readChannel, shapeOf } from '../../testing/stored-channels.fake.js';
import { conversation, conversationId, entriesOf } from '../../testing/stored-conversation.fake.js';

const CALL = callIdSchema.parse('call_1');
const FIRST = messageIdSchema.parse('00000000-0000-4000-8000-000000000001');
const DESCRIBED = {
  call: { id: 'call_1', name: 'read_file', input: { path: 'a.ts' } },
  description: 'reading a.ts',
};

useFixedClock();
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const world = () => {
  const made = conversation();

  return { ...made, channel: made.nodeOf(made.main.id) };
};

type World = ReturnType<typeof world>;

/**
 * Publishes the event `body` with its own `seq`, as the main session's or as `session`'s. The event
 * is parsed with the protocol's schema first, so a test never publishes one the loop could not.
 */
function publish(params: { world: World; body: object; seq?: number; session?: SessionId }) {
  const { world: made, body, seq = 0, session = made.main.id } = params;

  made.sessions.publish({ sessionId: session, event: agentEventSchema.parse({ seq, ...body }) });
}

/** What `channel` (the main agent's by default) holds once the writes so far have landed. */
async function stored(made: World, channel = made.channel) {
  const entries = await entriesOf({ world: made, channel });

  return { entries, shape: shapeOf(entries) };
}

/** Starts a sub-agent of the main session, as a tool call does. */
const startChild = (made: World) =>
  made.sessions.startChild({ parentId: made.main.id, startedByCall: CALL, title: 'Reader' });

/** An event the items do not replace, so the channel stores it: a notice of the context added. */
const note = (content = 'a note') => ({ type: 'context_added', hook: 'notes', content });

/** The events the items replace: the loop still sends them, and the channel does not store them. */
const replaced = [
  ['a text delta', { type: 'text_delta', text: 'Hello' }],
  ['a reasoning item', { type: 'reasoning', item: { source: 'test', data: 1 } }],
  ['the start of a tool call', { type: 'tool_call_started', ...DESCRIBED }],
  ['the batch of a turn’s calls', { type: 'tool_batch', calls: [DESCRIBED] }],
  [
    'a tool’s result',
    {
      type: 'tool_result',
      ...DESCRIBED,
      message: { role: 'tool', toolCallId: 'call_1', content: 'ok', isError: false },
      durationMs: 3,
    },
  ],
] satisfies readonly (readonly [string, object])[];

describe('an agent’s loop events on its channel', () => {
  it('are stored as event entries, in the order they came, numbered after opened', async () => {
    const made = world();

    publish({ world: made, seq: 0, body: note() });
    publish({ world: made, seq: 1, body: { type: 'turn_end', turn: 0, stopReason: 'end_turn' } });

    const { entries, shape } = await stored(made);

    expect(shape).toEqual(['opened s0', 'event s1', 'event s2']);
    expect(entries[1]).toMatchObject({
      channel: made.channel,
      event: { seq: 0, type: 'context_added', content: 'a note' },
    });
    expect(entries[2]).toMatchObject({ event: { seq: 1, type: 'turn_end', turn: 0 } });
  });

  it.each(replaced)(
    'do not include %s: the item says what it did, and the loop still sends the event',
    async (_name, body) => {
      const made = world();

      publish({ world: made, seq: 0, body });
      publish({ world: made, seq: 1, body: note() });

      expect(shapeOf(await entriesOf({ world: made, channel: made.channel }))).toEqual([
        'opened s0',
        'event s1',
      ]);
    },
  );

  it('are the entries the protocol serves, each with the channel it is on', async () => {
    const made = world();

    publish({ world: made, seq: 0, body: note() });
    publish({ world: made, seq: 1, body: { type: 'usage', usage: { tokens: null } } });

    for (const entry of await entriesOf({ world: made, channel: made.channel })) {
      expect(channelEntrySchema.safeParse(entry).success).toBe(true);
    }
  });

  it('are numbered with the node’s own updates: each takes the next place', async () => {
    const made = world();

    publish({ world: made, seq: 0, body: note() });
    made.sessions.report({ id: made.main.id, status: 'reading' });
    publish({ world: made, seq: 1, body: { type: 'turn_end', turn: 0, stopReason: 'end_turn' } });

    expect(shapeOf(await entriesOf({ world: made, channel: made.channel }))).toEqual([
      'opened s0',
      'event s1',
      'updated s2',
      'event s3',
    ]);
  });

  it('keep the user message they answer, when the stream’s entry had one', async () => {
    const made = world();

    made.sessions.setMessage({ sessionId: made.main.id, messageId: FIRST });
    publish({ world: made, seq: 0, body: note() });

    expect((await entriesOf({ world: made, channel: made.channel }))[1]).toMatchObject({
      messageId: FIRST,
    });
  });

  it('are stored on the channel of the session that sent them: a sub-agent’s on its own', async () => {
    const made = world();
    const child = startChild(made);

    publish({ world: made, session: child.id, body: note() });

    const own = await entriesOf({ world: made, channel: made.nodeOf(child.id) });
    const parent = await entriesOf({ world: made, channel: made.channel });

    expect(shapeOf(own)).toEqual(['opened s0', 'event s1']);
    expect(shapeOf(parent)).toEqual(['opened s0']);
  });

  it.each([
    ['a storage failure', { type: 'storage_failed', error: 'disk full' }],
    [
      'an extension’s own event',
      {
        type: 'extension_event',
        extension: 'acme',
        kind: 'acme.done',
        version: 1,
        data: {},
        text: 'Done',
      },
    ],
  ])('leave %s to the tree channel: an agent’s channel does not hold it', async (_name, body) => {
    const made = world();

    publish({ world: made, seq: 0, body });

    expect(shapeOf(await entriesOf({ world: made, channel: made.channel }))).toEqual(['opened s0']);
  });

  it('takes the run’s done after the agent ended, as the loop sends it, before the channel closes', async () => {
    const made = world();
    const child = startChild(made);

    // The loop ends a sub-agent's session and, in the same step, sends the run's last event.
    publish({ world: made, session: child.id, seq: 0, body: note('finished') });
    made.sessions.end({ id: child.id, state: 'completed' });
    publish({
      world: made,
      session: child.id,
      seq: 1,
      body: { type: 'done', reason: 'completed', messages: [], session: child },
    });

    const entries = await entriesOf({ world: made, channel: made.nodeOf(child.id) });

    expect(shapeOf(entries)).toEqual(['opened s0', 'event s1', 'event s2', 'closed s3']);
    expect(entries[1]).toMatchObject({ event: { type: 'context_added', content: 'finished' } });
    expect(entries[2]).toMatchObject({ event: { type: 'done', reason: 'completed' } });
  });

  it('closes an agent that ended with no done to wait for, at the end of the step', async () => {
    const made = world();
    const child = startChild(made);

    made.sessions.end({ id: child.id, state: 'completed' });

    // Read from the store with no flush of the writer: the close came by itself.
    await vi.waitFor(async () => {
      expect(
        shapeOf(
          await readChannel({
            store: made.store,
            id: conversationId,
            channel: made.nodeOf(child.id),
          }),
        ),
      ).toEqual(['opened s0', 'closed s1']);
    });
  });

  it('stops with the channel: nothing is stored after it closed', async () => {
    const made = world();
    const child = startChild(made);

    made.sessions.end({ id: child.id, state: 'completed' });
    await entriesOf({ world: made, channel: made.nodeOf(child.id) });
    publish({ world: made, session: child.id, body: note() });

    expect(shapeOf(await entriesOf({ world: made, channel: made.nodeOf(child.id) }))).toEqual([
      'opened s0',
      'closed s1',
    ]);
  });
});

describe('an event too large to store', () => {
  it('is stored as a marker with its type, its seq and its size, and the channel goes on', async () => {
    const made = world();
    const content = 'x'.repeat(100_000);

    publish({ world: made, seq: 4, body: note(content) });
    publish({ world: made, seq: 5, body: note() });

    const entries = await entriesOf({ world: made, channel: made.channel });

    expect(shapeOf(entries)).toEqual(['opened s0', 'event_omitted s1', 'event s2']);
    // What the protocol serves, read back from the store: the marker, and not the event.
    const marker = channelEntrySchema.parse(entries[1]);

    expect(marker).toMatchObject({ type: 'event_omitted', eventType: 'context_added', seq: 4 });
    expect('size' in marker && marker.size).toBeGreaterThan(100_000);
    expect(entries[1]).not.toHaveProperty('event');
    expect(entries[1]).not.toHaveProperty('content');
    // No call: only events the items do not replace are stored, and none of them is a call's.
    expect(entries[1]).not.toHaveProperty('call');
    // No failure: the channel took the marker and the entry after it.
    expect(made.failures).toEqual([]);
  });

  it('keeps one that fits just under the limit, whole', async () => {
    const made = world();

    publish({ world: made, seq: 0, body: note('x'.repeat(60_000)) });

    expect(shapeOf(await entriesOf({ world: made, channel: made.channel }))).toEqual([
      'opened s0',
      'event s1',
    ]);
  });

  it.each([
    ['a single note of tens of thousands of characters', 'x'.repeat(70_000)],
    // JSON writes a control character as six: 12,000 of them are 72,000, whatever the text length.
    ['a note of control characters that escape to more than the limit', '\u0001'.repeat(12_000)],
  ])('stores %s as a marker too: the text is kept only by the stream', async (_name, text) => {
    const made = world();

    publish({ world: made, seq: 7, body: note(text) });
    publish({ world: made, seq: 8, body: note('after') });

    const entries = await entriesOf({ world: made, channel: made.channel });

    expect(shapeOf(entries)).toEqual(['opened s0', 'event_omitted s1', 'event s2']);
    expect(entries[1]).toMatchObject({ eventType: 'context_added', seq: 7 });
    expect(made.failures).toEqual([]);
  });

  it('breaks only its channel, and tells it once, for an item the schema refuses', async () => {
    const made = world();
    const child = startChild(made);
    const own = made.nodeOf(child.id);
    // Reasoning that holds its state and says it left it out: one the schema refuses.
    const refused = { ...reasoningItemOf({ n: 1, data: 'x' }), omitted: 3 };

    publish({ world: made, seq: 0, body: note() });
    publishItem({ world: made, event: completedEvent(refused) });
    publish({ world: made, seq: 1, body: note() });
    publish({ world: made, session: child.id, body: note() });

    // What was told before it is stored; the channel then takes no more, and the run was not troubled.
    expect(shapeOf(await entriesOf({ world: made, channel: made.channel }))).toEqual([
      'opened s0',
      'event s1',
    ]);
    expect(made.failures).toHaveLength(1);
    // Another channel is not touched.
    expect(shapeOf(await entriesOf({ world: made, channel: own }))).toEqual([
      'opened s0',
      'event s1',
    ]);
  });
});

describe('a reply on an agent’s channel', () => {
  it('is one item entry when it completes, and none of the events it was made of', async () => {
    const made = world();

    publish({ world: made, seq: 0, body: { type: 'text_delta', text: 'Hel' } });
    publish({ world: made, seq: 1, body: { type: 'text_delta', text: 'lo' } });
    publishItem({ world: made, event: messageCompleted(1, 'Hello') });

    const { entries, shape } = await stored(made);

    expect(shape).toEqual(['opened s0', 'item s1']);
    expect(entries[1]).toMatchObject({ item: { kind: 'message', text: 'Hello' } });
    expect(channelEntrySchema.safeParse(entries[1]).success).toBe(true);
  });

  it('is stored before an event that comes after it, so the order is the order they happened', async () => {
    const made = world();

    publishItem({ world: made, event: messageCompleted(1, 'thinking') });
    publish({ world: made, seq: 1, body: note() });

    const { entries, shape } = await stored(made);

    expect(shape).toEqual(['opened s0', 'item s1', 'event s2']);
    expect(entries[1]).toMatchObject({ item: { kind: 'message', text: 'thinking' } });
    expect(entries[2]).toMatchObject({ event: { type: 'context_added' } });
  });

  it('is stored before the node’s next update and before its close', async () => {
    const made = world();
    const child = startChild(made);
    const channel = made.nodeOf(child.id);

    publishItem({ world: made, session: child.id, event: messageCompleted(1, 'one') });
    made.sessions.report({ id: child.id, status: 'reading' });
    publishItem({ world: made, session: child.id, event: messageCompleted(2, 'two') });
    made.sessions.end({ id: child.id, state: 'completed' });

    const entries = await entriesOf({ world: made, channel });

    expect(shapeOf(entries)).toEqual([
      'opened s0',
      'item s1',
      'updated s2',
      'item s3',
      'closed s4',
    ]);
    expect(entries[1]).toMatchObject({ item: { text: 'one' } });
    expect(entries[3]).toMatchObject({ item: { text: 'two' } });
  });

  it('is stored when the writer is flushed, without waiting for anything', async () => {
    const made = world();

    publishItem({ world: made, event: messageCompleted(1, 'almost') });

    expect(shapeOf(await entriesOf({ world: made, channel: made.channel }))).toEqual([
      'opened s0',
      'item s1',
    ]);
  });

  it('keeps the user message it answers', async () => {
    const made = world();

    made.sessions.setMessage({ sessionId: made.main.id, messageId: FIRST });
    publishItem({ world: made, event: messageCompleted(1, 'a') });

    const { entries, shape } = await stored(made);

    expect(shape).toEqual(['opened s0', 'item s1']);
    expect(entries[1]).toMatchObject({ messageId: FIRST, item: { text: 'a' } });
  });
});
