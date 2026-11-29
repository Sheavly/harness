import { describe, expect, it } from 'vitest';
import { ITEM_CHANNEL_FORMAT } from '@sheavly/protocol/channel/channel.constants';
import { channelEntrySchema } from '@sheavly/protocol/channel/channel.validator';
import { agentEventSchema } from '@sheavly/protocol/event/event.validator';
import { callIdSchema, messageIdSchema } from '@sheavly/protocol/message/message.validator';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import { useFixedClock } from '@sheavly/testing/clock/fixed-clock.fake';
import {
  completedEvent,
  deltaOf,
  itemIdOf,
  messageCompleted,
  messageStarted,
  reasoningItemOf,
  reasoningStarted,
  taskItemOf,
  toolItemOf,
  toolStarted,
} from '../../testing/item-events.fake.js';
import { itemWorld, publishItem, publishItems } from '../../testing/item-world.fake.js';
import { entryLines, loopBody, loopEventsOf } from '../../testing/loop-events.fake.js';
import { shapeOf } from '../../testing/stored-channels.fake.js';
import { conversation, entriesOf } from '../../testing/stored-conversation.fake.js';

const FIRST = messageIdSchema.parse('00000000-0000-4000-8000-000000000001');
const CALL = callIdSchema.parse('call_1');

useFixedClock();

type World = ReturnType<typeof itemWorld>;

/** What the main agent's channel holds once the writes so far have landed. */
const stored = (world: World) => entriesOf({ world, channel: world.channel });

describe('the form of an agent channel', () => {
  it('is named on its opened entry when the writer has an item source, and not otherwise', async () => {
    const items = itemWorld();
    const earlier = itemWorld({ items: false });

    expect((await stored(items))[0]).toMatchObject({ type: 'opened', format: ITEM_CHANNEL_FORMAT });
    expect((await stored(earlier))[0]).not.toHaveProperty('format');
  });

  it('is the item form for a sub-agent’s channel too, which the protocol serves', async () => {
    const world = itemWorld();
    const child = world.sessions.startChild({
      parentId: world.main.id,
      startedByCall: CALL,
      title: 'Reader',
    });
    const [opened] = await entriesOf({ world, channel: world.nodeOf(child.id) });

    expect(opened).toMatchObject({ type: 'opened', format: ITEM_CHANNEL_FORMAT });
    expect(channelEntrySchema.safeParse(opened).success).toBe(true);
  });
});

describe('the items an agent channel stores', () => {
  it('are one entry for each message, with the user message it answers', async () => {
    const world = itemWorld();

    world.sessions.setMessage({ sessionId: world.main.id, messageId: FIRST });
    publishItems(world, [
      messageStarted(1),
      deltaOf({ n: 1, offset: 0, text: 'Hel' }),
      deltaOf({ n: 1, offset: 3, text: 'lo.' }),
      messageCompleted(1, 'Hello.'),
    ]);

    const entries = await stored(world);

    expect(shapeOf(entries)).toEqual(['opened s0', 'item s1']);
    expect(entries[1]).toMatchObject({
      channel: world.channel,
      messageId: FIRST,
      item: { kind: 'message', id: itemIdOf(1), text: 'Hello.', reason: 'completed' },
    });
  });

  it('are one entry for each reasoning item, which arrives whole, with its replay state', async () => {
    const world = itemWorld();
    const item = reasoningItemOf({ n: 1, data: 'opaque state' });

    publishItems(world, [reasoningStarted(1), completedEvent(item)]);

    const entries = await stored(world);

    expect(shapeOf(entries)).toEqual(['opened s0', 'item s1']);
    expect(entries[1]).toMatchObject({ item });
    expect(entries[1]).not.toHaveProperty('messageId');
  });

  it('are one entry for each tool call, with its result inside, once it settles', async () => {
    const world = itemWorld();
    const settled = toolItemOf(1, {
      result: { content: 'file contents', isError: false, durationMs: 7 },
    });

    publishItems(world, [toolStarted(1), completedEvent(settled)]);

    const entries = await stored(world);

    // Starting it stores nothing: a tool still open leaves no entry.
    expect(shapeOf(entries)).toEqual(['opened s0', 'item s1']);
    expect(entries[1]).toMatchObject({
      item: { kind: 'tool_call', name: 'read_file', result: { content: 'file contents' } },
    });
  });

  it('hold the node a call launched, and no result, for a call that started a task', async () => {
    const world = itemWorld();
    const nodeId = nodeIdSchema.parse('node-9');
    const item = taskItemOf({ n: 1, nodeId });

    publishItems(world, [toolStarted(1), completedEvent(item)]);

    const [, entry] = await stored(world);

    expect(entry).toMatchObject({ item: { kind: 'tool_call', task: { nodeId } } });
    expect(entry?.item).not.toHaveProperty('result');
  });

  it('say how a tool call that was stopped ended, with the placeholder result', async () => {
    const world = itemWorld();
    const stopped = toolItemOf(1, {
      reason: 'interrupted',
      result: { content: 'Interrupted by the user', isError: true, durationMs: 0 },
    });

    publishItems(world, [toolStarted(1), completedEvent(stopped)]);

    expect((await stored(world))[1]).toMatchObject({
      item: { reason: 'interrupted', result: { isError: true } },
    });
  });

  it('are the entries the protocol serves, numbered with the node’s own updates', async () => {
    const world = itemWorld();

    publishItem({ world, event: messageCompleted(1, 'One') });
    world.sessions.report({ id: world.main.id, status: 'reading' });
    publishItem({ world, event: messageCompleted(2, 'Two') });

    const entries = await stored(world);

    expect(shapeOf(entries)).toEqual(['opened s0', 'item s1', 'updated s2', 'item s3']);

    for (const entry of entries) expect(channelEntrySchema.safeParse(entry).success).toBe(true);
  });

  it('are stored on the channel of the sub-agent that made them, and on no other', async () => {
    const world = itemWorld();
    const child = world.sessions.startChild({
      parentId: world.main.id,
      startedByCall: CALL,
      title: 'Reader',
    });

    publishItem({ world, session: child.id, event: messageCompleted(1, 'From the child') });

    expect(shapeOf(await entriesOf({ world, channel: world.nodeOf(child.id) }))).toEqual([
      'opened s0',
      'item s1',
    ]);
    expect(shapeOf(await stored(world))).toEqual(['opened s0']);
  });

  it('are ignored once their agent’s channel has closed', async () => {
    const world = itemWorld();
    const child = world.sessions.startChild({
      parentId: world.main.id,
      startedByCall: CALL,
      title: 'Reader',
    });

    world.sessions.end({ id: child.id, state: 'completed' });
    await entriesOf({ world, channel: world.nodeOf(child.id) });
    publishItem({ world, session: child.id, event: messageCompleted(1, 'Too late') });

    expect(shapeOf(await entriesOf({ world, channel: world.nodeOf(child.id) }))).toEqual([
      'opened s0',
      'closed s1',
    ]);
  });

  it('are stored when they complete after their agent ended, before the run’s done and the close', async () => {
    const world = itemWorld();
    const child = world.sessions.startChild({
      parentId: world.main.id,
      startedByCall: CALL,
      title: 'Reader',
    });
    const interrupted = toolItemOf(1, {
      reason: 'interrupted',
      result: { content: 'Interrupted by the user', isError: true, durationMs: 0 },
    });

    publishItem({ world, session: child.id, event: toolStarted(1) });
    world.sessions.end({ id: child.id, state: 'completed' });
    // The loop settles the call its end interrupted, then sends the run's last event, in one step.
    publishItem({ world, session: child.id, event: completedEvent(interrupted) });
    world.sessions.publish({
      sessionId: child.id,
      event: agentEventSchema.parse({
        seq: 0,
        type: 'done',
        reason: 'completed',
        messages: [],
        session: child,
      }),
    });

    const entries = await entriesOf({ world, channel: world.nodeOf(child.id) });

    expect(shapeOf(entries)).toEqual(['opened s0', 'item s1', 'event s2', 'closed s3']);
    expect(entries[1]).toMatchObject({
      item: { reason: 'interrupted', result: { isError: true } },
    });
  });

  it('are told to the followers as stored entries, and the live start of the item came first', async () => {
    const world = itemWorld();

    publishItems(world, [messageStarted(1), messageCompleted(1, 'Hi')]);
    await world.writer.flush();

    // The live start is told as it happens; the opened entry and the item are told once stored.
    expect(world.heard.map((event) => event.type)).toEqual(['live', 'stored', 'stored']);
    expect(world.heard.at(-1)).toMatchObject({
      type: 'stored',
      ordinal: 1,
      entry: { type: 'item', item: { id: itemIdOf(1) } },
    });
  });
});

describe('the loop events an agent channel in the item form stores', () => {
  const everyEvent = (world: World) => {
    const publish = loopEventsOf({ world });

    publish(loopBody.text('Reading.'));
    publish(loopBody.reasoning('state'));
    publish(loopBody.reasoningActivity());
    publish(loopBody.toolStarted());
    publish(loopBody.usage());
    publish(loopBody.turnEnd());
    publish(loopBody.toolBatch(['call_1']));
    publish(loopBody.toolResult());
    publish(loopBody.taskRunning());
    publish(loopBody.runState());
  };

  it('leave out the ones the items replace and keep every other, in the order they came', async () => {
    const world = itemWorld();

    everyEvent(world);

    expect(entryLines(await stored(world))).toEqual([
      'opened',
      'event reasoning_activity',
      'event usage',
      'event turn_end',
      'event run_state',
    ]);
  });

  it('are all stored, the text merged in its window, when the writer has no item source', async () => {
    const world = itemWorld({ items: false });

    everyEvent(world);
    publishItem({ world, event: messageCompleted(1, 'An item nothing stores') });

    expect(entryLines(await stored(world))).toEqual([
      'opened',
      'event text_delta',
      'event reasoning',
      'event reasoning_activity',
      'event tool_call_started',
      'event usage',
      'event turn_end',
      'event tool_batch',
      'event tool_result',
      'event task_running',
      'event run_state',
    ]);
  });

  it('are stored with the run’s start in the item form too', async () => {
    const world = itemWorld();

    world.writer.noteRunStarted({
      node: world.channel,
      cause: 'prompt',
      messageId: FIRST,
      text: 'Go',
    });
    publishItem({ world, event: messageCompleted(1, 'Done') });

    expect(entryLines(await stored(world))).toEqual(['opened', 'run_started', 'item message #1']);
  });
});

describe('a conversation with no item source', () => {
  it('stores no item, whatever the loop publishes', async () => {
    const plain = conversation();

    publishItem({ world: plain, event: messageCompleted(1, 'Hi') });

    const entries = await entriesOf({ world: plain, channel: plain.nodeOf(plain.main.id) });

    expect(shapeOf(entries)).toEqual(['opened s0']);
  });
});
