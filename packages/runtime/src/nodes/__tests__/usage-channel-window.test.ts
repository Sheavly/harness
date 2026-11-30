import { describe, expect, it } from 'vitest';
import { agentEventSchema } from '@sheavly/protocol/event/event.validator';
import { modelIdSchema } from '@sheavly/protocol/model/model.validator';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import { usageChannelEntrySchema } from '@sheavly/protocol/usage/usage-channel.validator';
import { applyUsageEntry, emptyUsage } from '@sheavly/protocol/usage/usage.utils';
import { shapeOf } from '../../testing/stored-channels.fake.js';
import {
  reopenedUsageConversation,
  usageConversation,
  usageEntriesOf,
} from '../../testing/usage-conversation.fake.js';

const TOKENS = { inputTokens: 1_000, outputTokens: 200, cacheReadTokens: 0, cacheWriteTokens: 0 };

const BIG = modelIdSchema.parse('4b1f9a52-3c5e-4a77-9d64-0e2b7f1c8a31');
const ODD = modelIdSchema.parse('9d2c7e10-6a4b-4f38-b1e5-5c0a8d3f2b72');

let seq = 0;

/** The main agent's model call reports its tokens and the window it ran against. */
function mainCalls(world: ReturnType<typeof usageConversation>) {
  seq += 1;
  world.sessions.publish({
    sessionId: world.main.id,
    event: agentEventSchema.parse({
      seq,
      type: 'usage',
      usage: { tokens: TOKENS, contextWindow: 200_000 },
    }),
  });
}

/** The usage the channel's snapshot holds, with the nodes read as records. */
async function snapshotOf(world: ReturnType<typeof usageConversation>) {
  const snapshot = await world.usage.snapshot();

  if (!('nodes' in snapshot)) throw new Error('not a usage snapshot');

  return snapshot;
}

describe('the context window a usage channel holds before a call', () => {
  it('gives the main agent’s record the window, with no call counted and no used figure', async () => {
    const made = usageConversation({ windowOf: () => 40_000 });
    const snapshot = await snapshotOf(made);

    expect(snapshot.total.calls).toBe(0);
    expect(snapshot.nodes).toEqual([
      expect.objectContaining({
        node: made.nodeOf(made.main.id),
        calls: 0,
        context: { window: 40_000 },
      }),
    ]);
    expect(snapshot.nodes[0]).not.toHaveProperty('context.used');
  });

  it('tells it as an entry a following client folds into the same usage as the snapshot', async () => {
    const made = usageConversation({ windowOf: () => 40_000 });
    const stored = (await usageEntriesOf(made)).map((entry) =>
      usageChannelEntrySchema.parse(entry),
    );
    const folded = stored.reduce((usage, entry) => applyUsageEntry({ usage, entry }), emptyUsage());
    const snapshot = await snapshotOf(made);

    expect(shapeOf(stored)).toEqual(['opened s0', 'node_usage s1']);
    expect(folded).toEqual({ total: snapshot.total, nodes: snapshot.nodes });
  });

  it('holds nothing for a conversation that is given no window', async () => {
    const made = usageConversation();

    expect((await snapshotOf(made)).nodes).toEqual([]);
  });

  it('holds nothing for a window the protocol would refuse, which would end the channel', async () => {
    const made = usageConversation({ windowOf: () => 0 });

    expect((await snapshotOf(made)).nodes).toEqual([]);
    expect(made.usage.writing()).toBe(true);
  });

  it('follows the provider: a model switch before the first call replaces the window, and one with none takes it away', async () => {
    let window: number | undefined = 40_000;
    const made = usageConversation({ windowOf: () => window });
    const record = async () => (await snapshotOf(made)).nodes[0]?.context;

    window = 1_000_000;
    made.sessions.setModel({
      id: made.main.id,
      modelId: BIG,
      effort: 'low',
    });
    expect(await record()).toEqual({ window: 1_000_000 });

    window = undefined;
    made.sessions.setModel({ id: made.main.id, modelId: ODD });
    expect(await record()).toBeUndefined();
  });

  it('tells nothing again for a model switch that leaves the window as it is', async () => {
    const made = usageConversation({ windowOf: () => 40_000 });

    made.sessions.setModel({ id: made.main.id, modelId: ODD });

    expect(shapeOf(await usageEntriesOf(made))).toEqual(['opened s0', 'node_usage s1']);
  });

  it('is replaced by the window of the first call, and a node that called keeps its own context', async () => {
    const made = usageConversation({ windowOf: () => 40_000 });

    mainCalls(made);

    const afterCall = await snapshotOf(made);

    expect(afterCall.nodes[0]).toMatchObject({
      calls: 1,
      context: { used: 1_200, cached: 0, window: 200_000 },
    });
    expect(afterCall.total.calls).toBe(1);

    made.sessions.setModel({ id: made.main.id, modelId: BIG });

    expect((await snapshotOf(made)).nodes[0]?.context).toEqual({
      used: 1_200,
      cached: 0,
      window: 200_000,
    });
  });

  it('is not given to a sub-agent', async () => {
    const made = usageConversation({ windowOf: () => 40_000 });

    made.sessions.startChild({
      parentId: made.main.id,
      startedByCall: callIdSchema.parse('call_1'),
      title: 'Reader',
    });

    expect((await snapshotOf(made)).nodes.map(({ node }) => node)).toEqual([
      made.nodeOf(made.main.id),
    ]);
  });

  it('gives a reopened conversation’s new main agent the window beside the earlier agent’s record', async () => {
    const first = usageConversation({ windowOf: () => 40_000 });
    const firstMain = first.nodeOf(first.main.id);

    mainCalls(first);
    await first.usage.flush();

    const second = await reopenedUsageConversation(first.store, () => 1_000_000);
    const snapshot = await snapshotOf(second);

    expect(snapshot.total.calls).toBe(1);
    expect(
      snapshot.nodes.map(({ node, calls, context }) => [node, calls, context?.window]),
    ).toEqual([
      [firstMain, 1, 200_000],
      [second.nodeOf(second.main.id), 0, 1_000_000],
    ]);
  });
});
