import { describe, expect, it } from 'vitest';
import { StoreError } from '@sheavly/core/errors/store.errors';
import type { ChannelEntry } from '@sheavly/core/store/store.types';
import {
  MAX_CHANNEL_ENTRY_CHARS,
  MAX_OMITTED_CALL_CHARS,
} from '@sheavly/protocol/channel/channel.constants';
import { nodeItemSchema } from '@sheavly/protocol/channel/item-entry.validator';
import { MAX_ITEM_DESCRIPTION_CHARS } from '@sheavly/protocol/item/item.constants';
import type { Item } from '@sheavly/protocol/item/item.types';
import { itemSchema } from '@sheavly/protocol/item/item.validator';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import { MAX_NODE_COMMAND_CHARS, MAX_NODE_ID_CHARS } from '@sheavly/protocol/node/node.constants';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import { outputRefSchema } from '@sheavly/protocol/output/output.validator';
import { sessionIdSchema } from '@sheavly/protocol/session/session.validator';
import { useFixedClock } from '@sheavly/testing/clock/fixed-clock.fake';
import {
  completedEvent,
  messageCompleted,
  reasoningItemOf,
  taskItemOf,
  toolItemOf,
} from '../../testing/item-events.fake.js';
import { itemWorld, publishItem } from '../../testing/item-world.fake.js';
import { entriesOf } from '../../testing/stored-conversation.fake.js';
import { MAX_TASK_OUTPUT_CHARS } from '../../tasks/tasks.constants.js';
import { itemEntry } from '../item-entry.utils.js';
import { MAX_TASK_PREVIEW_OUTPUT_CHARS, MAX_TASK_PREVIEW_TEXT_CHARS } from '../nodes.constants.js';

useFixedClock();

const HUGE = 'x'.repeat(100_000);
const PAIR = '\u{1F600}';

/**
 * The item the main agent's channel stores for `item`, which every case must parse as an `item`
 * entry, within an entry, and leave the channel taking the next item.
 */
async function storedItem(item: Item) {
  const world = itemWorld();

  publishItem({ world, event: completedEvent(item) });
  publishItem({ world, event: messageCompleted(99, 'Next') });

  const entries = await entriesOf({ world, channel: world.channel });
  const entry = entries[1];

  expect(entries.map((stored) => stored.type)).toEqual(['opened', 'item', 'item']);
  expect(entries[2]).toMatchObject({ item: { kind: 'message', text: 'Next' } });
  expect(entry && nodeItemSchema.safeParse(entry).success).toBe(true);
  expect(JSON.stringify(entry).length).toBeLessThanOrEqual(MAX_CHANNEL_ENTRY_CHARS);
  expect(world.writer.failure).toBeUndefined();
  expect(world.failures).toEqual([]);

  return itemSchema.parse(entry?.item);
}

/** The task a stored tool item holds, which the case expects it to. */
function taskOf(stored: Item | undefined) {
  expect(stored?.kind).toBe('tool_call');

  return stored?.kind === 'tool_call' ? stored.task : undefined;
}

describe('an item too large for an entry', () => {
  it('keeps its header and drops its result, saying how large it was', async () => {
    const result = { content: HUGE, isError: false, durationMs: 4 };
    const stored = await storedItem(toolItemOf(1, { result }));

    expect(stored).toMatchObject({
      kind: 'tool_call',
      name: 'read_file',
      description: 'calling read_file',
      turn: 0,
      reason: 'completed',
      input: { path: 'a.ts' },
      omitted: { result: JSON.stringify(result).length },
    });
    expect(stored).not.toHaveProperty('result');
    expect(stored).not.toHaveProperty('omitted.input');
  });

  it('drops the input too when the item is still too large, and keeps the call’s id', async () => {
    const result = { content: HUGE, isError: false, durationMs: 4 };
    const input = { data: HUGE };
    const callId = callIdSchema.parse('call_9');
    const stored = await storedItem(toolItemOf(1, { callId, input, result }));

    expect(stored).toMatchObject({
      callId,
      omitted: { result: JSON.stringify(result).length, input: JSON.stringify(input).length },
    });
    expect(stored).not.toHaveProperty('input');
    expect(stored).not.toHaveProperty('result');
  });

  it('drops a small result along with a large input: the result goes first', async () => {
    const input = { data: HUGE };
    const stored = await storedItem(toolItemOf(1, { input }));

    expect(stored).toMatchObject({ omitted: { input: JSON.stringify(input).length } });
    expect(stored).toHaveProperty('omitted.result');
  });

  it('keeps the node a launched task made and drops the input that was large', async () => {
    const nodeId = nodeIdSchema.parse('node-9');
    const launched = taskItemOf({ n: 1, nodeId });
    const stored = await storedItem({ ...launched, input: { data: HUGE } });

    expect(stored).toMatchObject({
      task: { nodeId },
    });
    expect(stored).toHaveProperty('omitted.input');
    expect(stored).not.toHaveProperty('input');
    expect(stored).not.toHaveProperty('omitted.result');
  });

  it('drops the replay state of reasoning, saying how large it was', async () => {
    const stored = await storedItem(reasoningItemOf({ n: 1, data: HUGE }));
    const state = { source: 'test', data: HUGE };

    expect(stored).toMatchObject({ kind: 'reasoning', reason: 'completed' });
    expect(stored).toHaveProperty('omitted', JSON.stringify(state).length);
    expect(stored).not.toHaveProperty('item');
  });

  it('is stored whole when it fits, the largest message an item holds included', async () => {
    const text = '\u{1F600}'.repeat(4_096);
    const world = itemWorld();

    publishItem({ world, event: messageCompleted(1, text) });

    const entries = await entriesOf({ world, channel: world.channel });

    expect(entries[1]).toMatchObject({ item: { kind: 'message', text } });
    expect(nodeItemSchema.safeParse(entries[1]).success).toBe(true);
  });
});

describe('a launched task too large for an entry', () => {
  const nodeId = nodeIdSchema.parse('node-9');
  const control = '\u0001';

  it.each([
    {
      field: 'command',
      info: { command: 'c'.repeat(130_000) },
      kept: { command: 'c'.repeat(MAX_TASK_PREVIEW_TEXT_CHARS), output: '' },
    },
    {
      field: 'output: control characters, six characters each as JSON',
      info: { output: control.repeat(30_000) },
      kept: { output: control.repeat(MAX_TASK_PREVIEW_OUTPUT_CHARS), command: 'sleep 1' },
    },
    {
      field: 'error',
      info: { error: 'e'.repeat(100_000) },
      kept: { error: 'e'.repeat(MAX_TASK_PREVIEW_TEXT_CHARS), command: 'sleep 1', output: '' },
    },
  ])('is stored with its $field cut to a preview, its identity kept', async ({ info, kept }) => {
    const stored = await storedItem(taskItemOf({ n: 1, nodeId, info }));

    expect(stored).toMatchObject({
      kind: 'tool_call',
      name: 'read_file',
      turn: 0,
      reason: 'completed',
    });
    expect(taskOf(stored)).toMatchObject({
      nodeId,
      durationMs: 2,
      info: { id: 'task_1', kind: 'task', status: 'running', ...kept },
    });
  });

  it('keeps the end of its output, cut at a code point', async () => {
    const output = `${PAIR.repeat(3_000)}x`;
    const stored = await storedItem(taskItemOf({ n: 1, nodeId, info: { output, command: HUGE } }));
    const kept = taskOf(stored)?.info.output ?? '';

    // Cutting 2,048 from the end would start inside a pair: one unit fewer is kept.
    expect(kept).toHaveLength(MAX_TASK_PREVIEW_OUTPUT_CHARS - 1);
    expect(output.endsWith(kept)).toBe(true);
    expect(kept.isWellFormed()).toBe(true);
  });

  it('keeps an output the item fits with whole, and cuts nothing else', async () => {
    const output = 'o'.repeat(30_000);
    const stored = await storedItem(taskItemOf({ n: 1, nodeId, info: { output } }));

    expect(taskOf(stored)?.info).toMatchObject({ output, command: 'sleep 1' });
  });

  it('fits with every field at its bound and every character six as JSON', () => {
    const text = (max: number) => control.repeat(max);
    const long = text(100_000);
    const launched = taskItemOf({
      n: 1,
      nodeId: nodeIdSchema.parse('n'.repeat(MAX_NODE_ID_CHARS)),
      info: {
        callId: callIdSchema.parse(text(MAX_OMITTED_CALL_CHARS)),
        agentSessionId: sessionIdSchema.parse('00000000-0000-4000-8000-000000000001'),
        command: text(MAX_NODE_COMMAND_CHARS),
        description: long,
        reason: long,
        error: long,
        output: text(MAX_TASK_OUTPUT_CHARS),
        outputLog: {
          ref: outputRefSchema.parse('00000000-0000-4000-8000-000000000002'),
          bytes: 1,
          status: 'incomplete',
          reason: long,
        },
      },
    });
    const worst = {
      ...launched,
      name: text(MAX_OMITTED_CALL_CHARS),
      description: text(MAX_ITEM_DESCRIPTION_CHARS),
      callId: callIdSchema.parse(text(MAX_OMITTED_CALL_CHARS)),
      input: { data: long },
    };
    const entry = itemEntry({ channel: 'node-1', cursor: 's1', at: 1, item: worst });
    const info = taskOf(itemSchema.parse(entry.item))?.info;

    expect(JSON.stringify(entry).length).toBeLessThanOrEqual(MAX_CHANNEL_ENTRY_CHARS);
    expect(nodeItemSchema.safeParse(entry).success).toBe(true);
    expect(info).toMatchObject({
      output: text(MAX_TASK_PREVIEW_OUTPUT_CHARS),
      command: text(MAX_TASK_PREVIEW_TEXT_CHARS),
      description: text(MAX_TASK_PREVIEW_TEXT_CHARS),
      reason: text(MAX_TASK_PREVIEW_TEXT_CHARS),
      error: text(MAX_TASK_PREVIEW_TEXT_CHARS),
      outputLog: { reason: text(MAX_TASK_PREVIEW_TEXT_CHARS) },
    });
    // The id of the call that launched it is longer than a bound it keeps is not: it is at it.
    expect(info?.callId).toHaveLength(MAX_OMITTED_CALL_CHARS);
  });

  it('is stored without the id of its call when that is longer than its bound', async () => {
    const callId = callIdSchema.parse('c'.repeat(MAX_OMITTED_CALL_CHARS + 1));
    const stored = await storedItem(taskItemOf({ n: 1, nodeId, info: { callId } }));

    expect(taskOf(stored)?.info).not.toHaveProperty('callId');
  });
});

describe('an item with a value JSON cannot hold', () => {
  it('is stored without its result, sized by its text, when an artifact holds a BigInt', async () => {
    const content = 'the text of the result';
    const stored = await storedItem(
      toolItemOf(1, {
        result: { content, isError: false, durationMs: 4, artifacts: [{ kind: 'k', size: 10n }] },
      }),
    );

    expect(stored).toMatchObject({ kind: 'tool_call', omitted: { result: content.length } });
    expect(stored).not.toHaveProperty('result');
    expect(stored).toHaveProperty('input');
  });

  it('is stored without its input, and its result when that is as it, when the input holds a BigInt', async () => {
    const stored = await storedItem(toolItemOf(1, { input: { size: 10n } }));

    expect(stored).toMatchObject({ omitted: { input: 1 } });
    expect(stored).toHaveProperty('omitted.result');
    expect(stored).not.toHaveProperty('input');
  });
});

describe('the header of a stored tool call', () => {
  it('is cut to its bounds, at a code point, so an over-long one never ends the channel', async () => {
    const stored = await storedItem(
      toolItemOf(1, {
        name: `${'n'.repeat(MAX_OMITTED_CALL_CHARS - 1)}${PAIR}`,
        description: `${'d'.repeat(MAX_ITEM_DESCRIPTION_CHARS - 1)}${PAIR}`,
      }),
    );

    expect(stored).toMatchObject({
      name: 'n'.repeat(MAX_OMITTED_CALL_CHARS - 1),
      description: 'd'.repeat(MAX_ITEM_DESCRIPTION_CHARS - 1),
    });
  });

  it('leaves out a call id longer than its bound, and an empty one, and never cuts one', async () => {
    const long = callIdSchema.parse('c'.repeat(MAX_OMITTED_CALL_CHARS + 1));
    const empty = callIdSchema.parse('');

    expect(await storedItem(toolItemOf(1, { callId: long }))).not.toHaveProperty('callId');
    expect(await storedItem(toolItemOf(2, { callId: empty }))).not.toHaveProperty('callId');
  });

  it('keeps a call id at its bound, and a name and description at theirs', async () => {
    const callId = callIdSchema.parse('c'.repeat(MAX_OMITTED_CALL_CHARS));
    const name = 'n'.repeat(MAX_OMITTED_CALL_CHARS);
    const description = 'd'.repeat(MAX_ITEM_DESCRIPTION_CHARS);

    expect(await storedItem(toolItemOf(1, { callId, name, description }))).toMatchObject({
      callId,
      name,
      description,
    });
  });

  it('is cut before the item is fitted: a header the loop never makes still stores the item', async () => {
    const result = { content: HUGE, isError: false, durationMs: 4 };
    const stored = await storedItem(
      toolItemOf(1, { name: 'n'.repeat(5_000), description: 'd'.repeat(5_000), result }),
    );

    expect(stored).toMatchObject({
      name: 'n'.repeat(MAX_OMITTED_CALL_CHARS),
      description: 'd'.repeat(MAX_ITEM_DESCRIPTION_CHARS),
      omitted: { result: JSON.stringify(result).length },
    });
  });
});

describe('an item that cannot be stored', () => {
  /** The world after `item` was published, once the writes so far have landed. */
  async function afterPublishing(item: Item) {
    const world = itemWorld();

    publishItem({ world, event: completedEvent(item) });

    const entries: ChannelEntry[] = await entriesOf({ world, channel: world.channel });

    return { world, entries };
  }

  // Reasoning that holds its state and says it left it out: one the schema refuses.
  const refused = { ...reasoningItemOf({ n: 1, data: 'x' }), omitted: 3 };

  it('ends its channel instead of storing a bad entry', async () => {
    const { world, entries } = await afterPublishing(refused);

    expect(entries.map((entry) => entry.type)).toEqual(['opened']);
    expect(world.writer.failure).toBeInstanceOf(StoreError);
    expect(world.writer.writing(world.channel)).toBe(false);
    expect(world.heard.map((event) => event.type)).toContain('failed');
    expect(world.failures).toHaveLength(1);
  });

  it('leaves the channel taking no more, as after a write that failed', async () => {
    const { world } = await afterPublishing(refused);

    publishItem({ world, event: messageCompleted(2, 'After') });

    expect((await entriesOf({ world, channel: world.channel })).map((e) => e.type)).toEqual([
      'opened',
    ]);
  });

  it('keeps what was stored before it, and the entries told before it', async () => {
    const world = itemWorld();

    publishItem({ world, event: messageCompleted(1, 'Before') });
    publishItem({ world, event: completedEvent(reasoningItemOf({ n: 2, data: 'x' })) });
    publishItem({
      world,
      event: completedEvent({ ...reasoningItemOf({ n: 3, data: 'x' }), omitted: 3 }),
    });

    const entries = await entriesOf({ world, channel: world.channel });

    expect(entries.map((entry) => entry.type)).toEqual(['opened', 'item', 'item']);
  });
});

describe('a write of an item that fails', () => {
  it('ends the channel as for any entry: its followers are told, and it takes no more', async () => {
    const world = itemWorld();

    publishItem({ world, event: messageCompleted(1, 'Stored') });
    await world.writer.flush();
    world.store.failWith(new Error('disk gone'));
    publishItem({ world, event: messageCompleted(2, 'Lost') });
    await world.writer.flush();
    world.store.failWith(undefined);
    publishItem({ world, event: messageCompleted(3, 'Never') });

    const entries = await entriesOf({ world, channel: world.channel });

    expect(entries.map((entry) => entry.type)).toEqual(['opened', 'item']);
    expect(world.writer.failure).toBeInstanceOf(StoreError);
    expect(world.writer.writing(world.channel)).toBe(false);
    expect(world.heard.at(-1)).toEqual({ type: 'failed' });
    expect(world.failures).toHaveLength(1);
  });
});
