import { describe, expect, it } from 'vitest';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import { MAX_RESTART_LOST_NODES } from '@sheavly/protocol/node/node.constants';
import { applyTreeEntry, emptyTree } from '@sheavly/protocol/tree/tree.utils';
import { treeChannelEntrySchema } from '@sheavly/protocol/tree/tree.validator';
import { readChannel } from '@sheavly/runtime/testing/stored-channels.fake';
import {
  answerWaitingApproval,
  askMainApproval,
  startRunningService,
} from '@sheavly/runtime/testing/tree-actions.fake';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import { say, scriptedConversations } from '../../testing/conversations.fake.js';
import { ranOnePrompt } from '../../testing/stored-conversation.fake.js';
import { storedTreeOf as storedTree } from '../../testing/stored-tree.fake.js';

const CALL = callIdSchema.parse('call_1');

/** A process that ran a prompt and stopped without closing: its tree is on the store as it left it. */
async function stopped() {
  const store = new MemoryConversationStore();
  const { id, conversations } = await ranOnePrompt(store);

  return { store, id, harness: conversations.get(id).harness };
}

type Stopped = Awaited<ReturnType<typeof stopped>>;

/** What a new host finds when it reopens the conversation: its stored tree entries. */
async function reopened(world: Pick<Stopped, 'store' | 'id'>) {
  const host = scriptedConversations({ store: world.store, replies: [say('two')] });

  await host.conversations.reopen(world.id);

  return {
    host,
    entries: await storedTree({
      store: world.store,
      id: world.id,
      harness: host.conversations.get(world.id).harness,
    }),
  };
}

const restartsOf = (entries: readonly { type: string }[]) =>
  entries.filter(({ type }) => type === 'server_restarted');

describe('reopening a conversation the server left work unfinished in', () => {
  it('writes one entry after the lost nodes and the approvals given up, before the agents it goes on with are told as updates', async () => {
    const world = await stopped();
    const { harness } = world;
    const waiting = askMainApproval(harness);

    harness.sessions.resume(harness.mainSession.id);
    harness.sessions.startChild({
      parentId: harness.mainSession.id,
      startedByCall: CALL,
      title: 'Reader',
    });
    startRunningService(harness);

    const before = await storedTree(world);
    const open = before
      .reduce((tree, entry) => applyTreeEntry({ tree, entry }), emptyTree())
      .nodes.filter(({ state }) => state === 'running' || state === 'idle');
    const { entries } = await reopened(world);
    const added = entries.slice(before.length);

    // Only the service is lost: the main agent and its sub-agent are gone on with, idle and
    // interrupted, under the nodes they had, which an update says and no opening repeats.
    expect(added.slice(0, 5).map(({ type }) => type)).toEqual([
      'node_closed',
      'approval_cancelled',
      'server_restarted',
      'node_updated',
      'node_updated',
    ]);
    expect(added.map(({ type }) => type)).not.toContain('node_opened');
    expect(restartsOf(entries)).toHaveLength(1);
    expect(added[2]).toMatchObject({
      lostNodes: open
        .filter(({ kind }) => kind === 'service')
        .map(({ id, kind }) => ({ id, kind })),
      lostNodeCount: 1,
      approvalsGivenUp: 1,
    });
    expect(added.slice(3, 5)).toMatchObject([
      { node: { kind: 'agent', state: 'idle', lastOutcome: 'interrupted' } },
      { node: { kind: 'agent', state: 'idle', lastOutcome: 'interrupted' } },
    ]);
    expect(open.map(({ kind }) => kind).sort()).toEqual(['agent', 'agent', 'service']);

    answerWaitingApproval(harness);
    await waiting;
  });

  it('lists at most the bound and counts the rest', async () => {
    const world = await stopped();

    for (let index = 0; index < MAX_RESTART_LOST_NODES + 5; index += 1) {
      startRunningService(world.harness);
    }

    const before = await storedTree(world);
    const { entries } = await reopened(world);
    const [restart] = restartsOf(entries);

    expect(entries.length).toBeGreaterThan(before.length);
    expect(restart).toMatchObject({
      // The services only: the main agent is gone on with, not lost.
      lostNodeCount: MAX_RESTART_LOST_NODES + 5,
      approvalsGivenUp: 0,
    });
    expect(restart && 'lostNodes' in restart && restart.lostNodes).toHaveLength(
      MAX_RESTART_LOST_NODES,
    );
  });

  it('is not written when the stored tree channel cannot be gone on from', async () => {
    const world = await stopped();

    startRunningService(world.harness);

    const stored = await storedTree(world);

    // An entry no client could read, numbered as the next one.
    const unreadable = { channel: 'tree', cursor: `s${String(stored.length)}`, at: 7, type: 'x' };

    await world.store.channel({ id: world.id, channel: 'tree' }).append(unreadable);
    await scriptedConversations({ store: world.store, replies: [] }).conversations.reopen(world.id);

    const entries = await readChannel({ store: world.store, id: world.id, channel: 'tree' });

    expect(entries).toHaveLength(stored.length + 1);
    expect(entries.map(({ type }) => type)).not.toContain('server_restarted');
  });
});

/** The nodes of `entries` that are still open once they are folded: what a reopen would close. */
const openNodesOf = (entries: Parameters<typeof applyTreeEntry>[0]['entry'][]) =>
  entries
    .reduce((tree, entry) => applyTreeEntry({ tree, entry }), emptyTree())
    .nodes.filter(({ state }) => state === 'running' || state === 'idle');

describe('the restart entry as it is written', () => {
  it('holds exactly the schema’s own keys, with no title or text, and a node by id and kind only', async () => {
    const world = await stopped();

    startRunningService(world.harness);

    const { entries } = await reopened(world);
    const restart = restartsOf(entries)[0];
    const schema = treeChannelEntrySchema.options.find(
      (option) => option.shape.type.value === 'server_restarted',
    );

    // The order stamp is an optional merge key every durable entry may carry: it says nothing of
    // what the notice holds, so it is left out of the comparison.
    const keysOf = (value: object) =>
      Object.keys(value)
        .filter((key) => key !== 'order')
        .sort();

    expect(keysOf(restart ?? {})).toEqual(keysOf(schema?.shape ?? {}));
    expect(keysOf(restart ?? {})).toEqual([
      'approvalsGivenUp',
      'at',
      'channel',
      'cursor',
      'lostNodeCount',
      'lostNodes',
      'type',
    ]);

    const listed = entries.flatMap((entry) =>
      entry.type === 'server_restarted' ? entry.lostNodes : [],
    );

    expect(listed.length).toBeGreaterThan(0);

    for (const node of listed) expect(Object.keys(node).sort()).toEqual(['id', 'kind']);
  });
});

describe('reopening a conversation that already holds a restart entry', () => {
  it('writes one new entry for new unfinished nodes, leaves the old one as it was and counts no stored entry as work', async () => {
    const world = await stopped();

    startRunningService(world.harness);

    const first = await reopened(world);
    const [firstRestart] = restartsOf(first.entries);

    // A second stop: this process's own work is left unfinished, and a new service with it.
    startRunningService(first.host.conversations.get(world.id).harness);

    const before = await storedTree({
      ...world,
      harness: first.host.conversations.get(world.id).harness,
    });
    const open = openNodesOf(before);
    const second = await reopened(world);
    const restarts = restartsOf(second.entries);

    expect(restarts).toHaveLength(2);
    expect(restarts[0]).toEqual(firstRestart);
    expect(second.entries.slice(0, before.length)).toEqual(before);
    // The main agent is open too, and is gone on with: only the new service is lost.
    const lost = open.filter(({ kind }) => kind !== 'agent');

    expect(restarts[1]).toMatchObject({
      lostNodes: lost.map(({ id, kind }) => ({ id, kind })),
      lostNodeCount: lost.length,
      approvalsGivenUp: 0,
    });
    expect(lost).toHaveLength(1);
    expect(open.length).toBeGreaterThan(1);
  });
});

describe('reopening a conversation that holds a restart entry and nothing unfinished', () => {
  it('writes no second entry when it is closed and reopened again and again', async () => {
    const world = await stopped();

    startRunningService(world.harness);

    const first = await reopened(world);

    await first.host.conversations.close(world.id);

    const second = await reopened(world);

    await second.host.conversations.close(world.id);

    const third = await reopened(world);

    expect(restartsOf(first.entries)).toHaveLength(1);
    expect(restartsOf(second.entries)).toHaveLength(1);
    expect(restartsOf(third.entries)).toHaveLength(1);
  });

  it('writes nothing of a repair for the stored restart entry alone: it is no open node and no approval', async () => {
    const world = await stopped();

    startRunningService(world.harness);

    const first = await reopened(world);

    const { harness } = first.host.conversations.get(world.id);

    await first.host.conversations.close(world.id);

    const stored = await storedTree({ ...world, harness });
    const { entries } = await reopened(world);
    const added = entries.slice(stored.length).map(({ type }) => type);

    expect(restartsOf(stored)).toHaveLength(1);
    // The main agent stays open between lives; nothing else is left to close.
    expect(openNodesOf(stored).map(({ kind }) => kind)).toEqual(['agent']);
    expect(added).not.toContain('node_closed');
    expect(added).not.toContain('approval_cancelled');
    expect(added).not.toContain('server_restarted');
  });
});

describe('reopening a conversation with nothing unfinished', () => {
  it('writes no restart entry, however often it is closed and reopened', async () => {
    const store = new MemoryConversationStore();
    const { id, conversations } = await ranOnePrompt(store);

    // Closed cleanly: every node is closed on the tree.
    await conversations.close(id);

    const first = await reopened({ store, id });

    await first.host.conversations.close(id);

    const second = await reopened({ store, id });

    expect(restartsOf(first.entries)).toHaveLength(0);
    expect(restartsOf(second.entries)).toHaveLength(0);
  });

  it('writes nothing for a conversation that is already live', async () => {
    const world = await stopped();
    const { host, entries } = await reopened(world);

    await host.conversations.reopen(world.id);

    const again = await storedTree({
      ...world,
      harness: host.conversations.get(world.id).harness,
    });

    expect(again).toHaveLength(entries.length);
  });
});
