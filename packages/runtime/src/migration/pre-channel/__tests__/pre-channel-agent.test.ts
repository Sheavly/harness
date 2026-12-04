import { ITEM_CHANNEL_FORMAT } from '@sheavly/protocol/channel/channel.constants';
import { channelEntrySchema } from '@sheavly/protocol/channel/channel.validator';
import { compareEntryOrder } from '@sheavly/protocol/channel/channel.utils';
import { describe, expect, it } from 'vitest';
import { PreChannelError } from '../../../errors/pre-channel.errors.js';
import { itemsOf, lines } from '../../../testing/channel-log.fake.js';
import { loopBody } from '../../../testing/loop-events.fake.js';
import { agentChannels, agentEntries, agentsOf } from '../../../testing/pre-channel-agents.fake.js';
import {
  childId,
  childInfo,
  doneBody,
  endedAs,
  finishedTask,
  firstMessage,
  grandchildId,
  grandchildInfo,
  mainId,
  mainInfo,
  OldStream,
  taskInfo,
  taskRunningBody,
  userRecord,
} from '../../../testing/pre-channel-stream.fake.js';
import { sourcesOf, story } from '../../../testing/pre-channel-story.fake.js';
import { planPreChannel } from '../pre-channel-plan.helper.js';

const storySources = () => {
  const { entries, history } = story();

  return sourcesOf({ entries, history });
};

const sourcesOfStream = (stream: OldStream) => sourcesOf({ entries: stream.entries, history: [] });

describe('an agent’s channel built from the stream, in the item form', () => {
  it('holds the prompt, the text and the items of each run in order, and ends closed', async () => {
    const { read } = await agentChannels(storySources());

    expect(lines(read.get('a1') ?? [])).toEqual([
      'opened',
      'run_started',
      'message Hello',
      'event turn_end',
      'tool call_1 turn 1 completed',
      'message run one',
      'event done',
      'updated',
      'updated',
      'run_started',
      'message Bye',
      'event done',
      'closed',
    ]);
  });

  it('says the item form on its opened entry, and numbers each entry with no gap', async () => {
    const { read } = await agentChannels(storySources());

    for (const entries of read.values()) {
      expect(entries[0]).toMatchObject({ type: 'opened', format: ITEM_CHANNEL_FORMAT });
      expect(entries.map((entry) => entry.cursor)).toEqual(
        entries.map((_, index) => `s${String(index)}`),
      );
      expect(entries.at(-1)?.type).toBe('closed');
    }
  });

  it('tells each run’s prompt as the text of the message that started it', async () => {
    const { read } = await agentChannels(storySources());
    const starts = (read.get('a1') ?? []).filter((entry) => entry.type === 'run_started');

    expect(starts.map((entry) => [entry.cause, entry.text])).toEqual([
      ['prompt', 'first prompt'],
      ['prompt', 'second prompt'],
    ]);
  });

  it('tells a run that goes on from the same message as a wake, with no text', async () => {
    const message = firstMessage();
    const stream = new OldStream()
      .appendUpdate({ type: 'session_started', session: mainInfo() })
      .appendEvent({ session: mainId(), body: loopBody.text('a'), messageId: message })
      .appendEvent({ session: mainId(), body: doneBody(mainInfo()), messageId: message })
      .appendEvent({ session: mainId(), body: loopBody.text('b'), messageId: message })
      .appendEvent({ session: mainId(), body: doneBody(mainInfo()), messageId: message });
    const history = [userRecord({ seq: 0, content: 'go', id: message, at: 1_001 })];
    const { read } = await agentChannels(sourcesOf({ entries: stream.entries, history }));
    const starts = (read.get('a1') ?? []).filter((entry) => entry.type === 'run_started');

    expect(starts.map((entry) => [entry.cause, entry.text, entry.messageId])).toEqual([
      ['prompt', 'go', message],
      ['wake', undefined, message],
    ]);
  });

  it('names the session on its opened entry, and on each updated entry', async () => {
    const { read } = await agentChannels(storySources());
    const withNode = (channel: string) =>
      (read.get(channel) ?? []).filter((entry) => entry.node !== undefined);

    expect(withNode('a1').map((entry) => entry.type)).toEqual(['opened', 'updated', 'updated']);

    for (const entry of withNode('a1')) {
      expect(entry.node).toMatchObject({ sessionId: mainId() });
    }

    for (const entry of withNode('a2')) {
      expect(entry.node).toMatchObject({ sessionId: childId() });
    }
  });

  it('is valid for every entry, as a reader of the channel checks them', async () => {
    const { read } = await agentChannels(storySources());

    for (const entries of read.values()) {
      for (const entry of entries) expect(channelEntrySchema.safeParse(entry).success).toBe(true);
    }
  });

  it('makes a sub-agent’s opened entry name a real cursor of its parent’s channel, at or before its spawning item', async () => {
    const { read } = await agentChannels(storySources());
    const main = read.get('a1') ?? [];
    const spawnedAt = read.get('a2')?.[0]?.spawnedAt;
    const cursors = main.map((entry) => entry.cursor);
    const toolItem = main.findIndex(
      (entry) => entry.type === 'item' && itemsOf([entry])[0]?.kind === 'tool_call',
    );

    const cursor =
      typeof spawnedAt === 'object' && spawnedAt !== null && 'cursor' in spawnedAt
        ? String(spawnedAt.cursor)
        : '';

    expect(spawnedAt).toMatchObject({ channel: 'a1' });
    expect(cursors).toContain(cursor);
    expect(cursors.indexOf(cursor)).toBeLessThanOrEqual(toolItem);
  });

  it('takes a sub-agent of a sub-agent as a child of the sub-agent’s channel', async () => {
    const stream = new OldStream()
      .appendUpdate({ type: 'session_started', session: mainInfo() })
      .appendUpdate({ type: 'session_started', session: childInfo() })
      .appendEvent({ session: childId(), body: loopBody.text('delegating') })
      .appendUpdate({ type: 'session_started', session: grandchildInfo() })
      .appendEvent({ session: grandchildId(), body: loopBody.text('deep') });
    const { read } = await agentChannels(sourcesOfStream(stream));

    expect(read.get('a3')?.[0]?.spawnedAt).toMatchObject({ channel: 'a2', cursor: 's1' });
    expect(lines(read.get('a3') ?? [])).toEqual(['opened', 'message deep', 'closed']);
  });

  it('names the new node a launched task is on its call, replacing the id the old stream held', async () => {
    const { read } = await agentChannels(storySources());
    const [item] = itemsOf((read.get('a1') ?? []).filter((entry) => entry.type === 'item')).filter(
      (each) => each.kind === 'tool_call',
    );

    expect(item?.kind === 'tool_call' && item.task?.nodeId).toBe('a2');
  });

  it('names the node of a command’s task even when the old event named none', async () => {
    const stream = new OldStream()
      .appendUpdate({ type: 'session_started', session: mainInfo() })
      .appendEvent({ session: mainId(), body: loopBody.toolStarted('call_2') })
      .appendTask({ type: 'task_started', session: mainId(), task: taskInfo() })
      .appendEvent({
        session: mainId(),
        body: taskRunningBody({ call: 'call_2', task: taskInfo() }),
      })
      .appendTask({ type: 'task_ended', session: mainId(), task: taskInfo(finishedTask(5)) });
    const { read } = await agentChannels(sourcesOfStream(stream));
    const [item] = itemsOf((read.get('a1') ?? []).filter((entry) => entry.type === 'item'));

    expect(item?.kind === 'tool_call' && item.task?.nodeId).toBe('c2');
  });

  it('closes an agent the stream never saw end as lost, with no outcome', async () => {
    const stream = new OldStream()
      .appendUpdate({ type: 'session_started', session: mainInfo() })
      .appendUpdate({ type: 'session_started', session: childInfo() })
      .appendEvent({ session: childId(), body: loopBody.text('cut off') });
    const { read } = await agentChannels(sourcesOfStream(stream));
    const closed = read.get('a2')?.at(-1);

    expect(closed).toMatchObject({ type: 'closed', state: 'lost' });
    expect(closed).not.toHaveProperty('outcome');
  });

  it('closes a finished sub-agent after the done of its run, with how it ended', async () => {
    const { read } = await agentChannels(storySources());

    expect(lines(read.get('a2') ?? [])).toEqual([
      'opened',
      'message child work',
      'event done',
      'closed',
    ]);
    expect(read.get('a2')?.at(-1)).toMatchObject({ state: 'completed', outcome: 'completed' });
  });

  it('keeps an event too large for an entry as a stub that names its call, so its tool item is still told', async () => {
    const huge = {
      ...loopBody.toolResult('call_1'),
      message: { role: 'tool', toolCallId: 'call_1', content: 'x'.repeat(70_000), isError: false },
    };
    const stream = new OldStream()
      .appendUpdate({ type: 'session_started', session: mainInfo() })
      .appendEvent({ session: mainId(), body: loopBody.toolStarted('call_1') })
      .appendEvent({ session: mainId(), body: huge });
    const { read } = await agentChannels(sourcesOfStream(stream));
    const [item] = itemsOf((read.get('a1') ?? []).filter((entry) => entry.type === 'item'));

    expect(item).toMatchObject({ kind: 'tool_call', callId: 'call_1', reason: 'completed' });
    expect(item?.kind === 'tool_call' && item.omitted?.result).toBeGreaterThan(65_000);
  });

  it('gives every channel a rising order, and the entries of all of them the order the stream had', async () => {
    const { read } = await agentChannels(storySources());
    const all = [...read].flatMap(([channel, entries]) =>
      entries.map((entry) => ({ channel, entry })),
    );
    const placeOf = ({ channel, entry }: (typeof all)[number]) => ({
      channel,
      cursor: entry.cursor,
      at: entry.at,
      order: Number(entry.order),
    });
    const sorted = [...all].sort((a, b) => compareEntryOrder({ a: placeOf(a), b: placeOf(b) }));
    const position = (channel: string, type: string, text?: string) =>
      sorted.findIndex(
        ({ channel: of, entry }) =>
          of === channel &&
          entry.type === type &&
          (text === undefined ||
            itemsOf([entry]).some((item) => item.kind === 'message' && item.text === text)),
      );

    for (const entries of read.values()) {
      const orders = entries.map((entry) => Number(entry.order));

      expect(orders).toEqual([...orders].sort((a, b) => a - b));
      expect(new Set(orders).size).toBe(orders.length);
    }

    expect(position('a1', 'item', 'Hello')).toBeLessThan(position('a2', 'opened'));
    expect(position('a2', 'opened')).toBeLessThan(position('a2', 'closed'));
    expect(position('a2', 'closed')).toBeLessThan(position('a1', 'item', 'run one'));
    expect(position('a1', 'item', 'run one')).toBeLessThan(position('a1', 'item', 'Bye'));
  });

  it('is the same channel every time it is built from the same stream', async () => {
    const first = await agentChannels(storySources());
    const second = await agentChannels(storySources());

    expect([...first.read]).toEqual([...second.read]);
  });

  it('fails with a typed error that names no content when a child’s parent was not read first', async () => {
    const sources = storySources();
    const { plan } = await planPreChannel(sources);
    const [, child] = agentsOf(plan);

    if (!child) throw new PreChannelError({ reason: 'incomplete' });

    const caught = await agentEntries({ sources, plan, node: child, maps: new Map() })
      .next()
      .catch((caughtError: unknown) => caughtError);

    expect(caught).toBeInstanceOf(PreChannelError);
    expect(caught).toMatchObject({ reason: 'spawn_unmapped', channel: 'a2' });
    expect(caught instanceof Error && caught.message).not.toMatch(/Child|Hello|prompt/u);
  });

  it('gives a session that ended and then appeared again a channel of its own for its second life', async () => {
    const stream = new OldStream()
      .appendUpdate({ type: 'session_started', session: mainInfo() })
      .appendUpdate({ type: 'session_ended', session: mainInfo(endedAs('failed')) })
      .appendEvent({ session: mainId(), body: loopBody.text('after') });
    const { read } = await agentChannels(sourcesOfStream(stream));

    expect(lines(read.get('a1') ?? [])).toEqual(['opened', 'closed']);
    expect(lines(read.get('a2') ?? [])).toEqual(['opened', 'message after', 'closed']);
  });
});
