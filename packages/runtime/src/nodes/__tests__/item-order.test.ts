import { describe, expect, it } from 'vitest';
import { messageIdSchema } from '@sheavly/protocol/message/message.validator';
import { useFixedClock } from '@sheavly/testing/clock/fixed-clock.fake';
import {
  completedEvent,
  deltaOf,
  messageCompleted,
  messageStarted,
  toolCompleted,
  toolItemOf,
  toolStarted,
} from '../../testing/item-events.fake.js';
import { itemWorld, publishItem, publishItems } from '../../testing/item-world.fake.js';
import { entryLines, loopBody, loopEventsOf } from '../../testing/loop-events.fake.js';
import { entriesOf } from '../../testing/stored-conversation.fake.js';

const FIRST = messageIdSchema.parse('00000000-0000-4000-8000-000000000001');

useFixedClock();

type World = ReturnType<typeof itemWorld>;

/**
 * What the main agent's channel holds once the writes so far have landed, as lines. The loop
 * publishes an item the moment it happens (`sample.helper`, `turn.helper`) and its events as they are
 * released, so the stored order is the order the writer was told in.
 */
const storedLines = async (world: World) =>
  entryLines(await entriesOf({ world, channel: world.channel }));

/** The start of a reply: the text streams, as items and as events, and the first chunk starts the item. */
function streamText(params: {
  world: World;
  events: ReturnType<typeof loopEventsOf>;
  n: number;
  text: string;
}) {
  const { world, events, n, text } = params;

  publishItems(world, [messageStarted(n), deltaOf({ n, offset: 0, text })]);
  events(loopBody.text(text));
}

/**
 * A model call that says `text` (item 1) and calls a tool (item 2, still running): the message
 * completes when the call arrives, the tool item starts and its event is sent, and the model call
 * ends with `usage`, then `turn_end`.
 */
function turnWithToolCall(params: {
  world: World;
  events: ReturnType<typeof loopEventsOf>;
  text: string;
}) {
  const { world, events, text } = params;

  streamText({ world, events, n: 1, text });
  publishItems(world, [messageCompleted(1, text), toolStarted(2)]);
  events(loopBody.toolStarted());
  events(loopBody.usage());
  events(loopBody.turnEnd());
}

describe('the order of an agent channel in the item form', () => {
  it('has a message before the call’s usage and its turn_end, and the tool after them when it settles later', async () => {
    const world = itemWorld();
    const events = loopEventsOf({ world });

    turnWithToolCall({ world, events, text: 'Let me look.' });
    // The tool settles after the turn ended: the item, then the events the turn releases.
    publishItem({ world, event: toolCompleted(2) });
    events(loopBody.toolBatch(['call_1']));
    events(loopBody.toolResult());

    expect(await storedLines(world)).toEqual([
      'opened',
      'item message #1',
      'event usage',
      'event turn_end',
      'item tool_call #2',
    ]);
  });

  it('has a tool that settles while the model still streams before the usage of that call', async () => {
    const world = itemWorld();
    const events = loopEventsOf({ world });

    publishItems(world, [toolStarted(1), toolCompleted(1)]);
    events(loopBody.toolStarted());
    streamText({ world, events, n: 2, text: 'More text.' });
    publishItem({ world, event: messageCompleted(2, 'More text.') });
    events(loopBody.usage());
    events(loopBody.turnEnd());

    expect(await storedLines(world)).toEqual([
      'opened',
      'item tool_call #1',
      'item message #2',
      'event usage',
      'event turn_end',
    ]);
  });

  it('has parallel tools in the order they settled, not the order they started', async () => {
    const world = itemWorld();

    publishItems(world, [
      toolStarted(1, 'read_file'),
      toolStarted(2, 'grep'),
      toolStarted(3, 'ls'),
      toolCompleted(3, 'ls'),
      toolCompleted(1, 'read_file'),
      toolCompleted(2, 'grep'),
    ]);

    expect(await storedLines(world)).toEqual([
      'opened',
      'item tool_call #3',
      'item tool_call #1',
      'item tool_call #2',
    ]);
  });

  it('has the done of a run after every item of the run, and nothing of an open item', async () => {
    const world = itemWorld();
    const events = loopEventsOf({ world });

    turnWithToolCall({ world, events, text: 'Reading.' });
    publishItem({ world, event: toolCompleted(2) });
    events(loopBody.toolResult());
    // The next model call answers, and its reply is the last item.
    streamText({ world, events, n: 3, text: 'Done.' });
    publishItem({ world, event: messageCompleted(3, 'Done.') });
    events(loopBody.usage());
    events(loopBody.turnEnd());
    events(loopBody.done(world.main));

    expect(await storedLines(world)).toEqual([
      'opened',
      'item message #1',
      'event usage',
      'event turn_end',
      'item tool_call #2',
      'item message #3',
      'event usage',
      'event turn_end',
      'event done',
    ]);
  });

  it('stores no item for one that never completed, and holds none open after the done', async () => {
    const world = itemWorld();
    const events = loopEventsOf({ world });

    publishItem({ world, event: toolStarted(1) });
    events(loopBody.done(world.main));

    expect(await storedLines(world)).toEqual(['opened', 'event done']);
    expect(world.writer.openItems(world.channel)).toEqual([]);
  });

  it('has the start of a run, a reasoning item and a message in the order the loop made them', async () => {
    const world = itemWorld();
    const events = loopEventsOf({ world });

    world.writer.noteRunStarted({ node: world.channel, cause: 'wake', messageId: FIRST });
    events(loopBody.reasoningActivity());
    publishItem({ world, event: completedEvent(toolItemOf(1)) });
    events(loopBody.usage());

    expect(await storedLines(world)).toEqual([
      'opened',
      'run_started',
      'event reasoning_activity',
      'item tool_call #1',
      'event usage',
    ]);
  });
});
