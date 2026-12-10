import { describe, expect, it } from 'vitest';
import { StoreError } from '@sheavly/core/errors/store.errors';
import { readHistoryEntries } from '@sheavly/core/store/history-log.helper';
import type { HistoryLog } from '@sheavly/core/store/store.types';
import type { SessionId } from '@sheavly/protocol/session/session.types';
import { historyMessageSchema } from '@sheavly/protocol/history/history.validator';
import type { HistoryMessage } from '@sheavly/protocol/history/history.types';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { readChannel, shapeOf } from '@sheavly/runtime/testing/stored-channels.fake';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import { ranOnePrompt, settledOf } from '../../testing/stored-conversation.fake.js';
import {
  CALL,
  cutCall,
  historyOf,
  reopened,
  reply,
  revivedOf,
  stopped,
  task,
} from '../../testing/restored-world.fake.js';
import { storedTreeOf } from '../../testing/stored-tree.fake.js';
import { INTERRUPTED_CALL } from '../conversations.constants.js';
import type { StoredChannelsProblem } from '../conversations.types.js';

/** A store whose history log of one session cannot be read once `broken` is set, as a disk's can. */
class FlakyHistory extends MemoryConversationStore {
  broken: SessionId | undefined;

  override history(params: { id: ConversationId; session?: SessionId | undefined }): HistoryLog {
    const log = super.history(params);

    if (params.session === undefined || params.session !== this.broken) return log;

    return {
      append: async (records) => log.append(records),
      read: () => ({
        [Symbol.asyncIterator]: () => ({
          next: () => Promise.reject(new StoreError({ reason: 'failed', message: 'unreadable' })),
        }),
      }),
    };
  }
}

describe('reopening a conversation whose sub-agents were open', () => {
  it('brings an idle sub-agent back idle, and a running one idle with the outcome interrupted, under the node ids they had; the main agent keeps its node', async () => {
    const world = await stopped();
    const { harness } = (await reopened(world)).conversations.get(world.id);
    const { sessions, mainSession } = harness;

    expect(sessions.get(world.idle.id)).toMatchObject({ state: 'idle', lastOutcome: 'completed' });
    expect(sessions.get(world.running.id)).toMatchObject({
      state: 'idle',
      lastOutcome: 'interrupted',
    });
    expect(sessions.get(mainSession.id)).toMatchObject({ state: 'idle' });
    expect(mainSession.id).toBe(world.harness.mainSession.id);
    expect(sessions.nodeIdOf(world.idle.id)).toBe(world.nodes.idle);
    expect(sessions.nodeIdOf(world.running.id)).toBe(world.nodes.running);
    expect(sessions.nodeIdOf(mainSession.id)).toBe(world.nodes.main);
    // They wait for the extension that runs sub-agents to take them over, once.
    expect(sessions.takeRestoredAgents().map(({ id }) => id)).toEqual([
      world.idle.id,
      world.running.id,
    ]);
  });

  it('goes on in the channel of each, with no second opening, and leaves a service that was running lost', async () => {
    const world = await stopped();
    const channelOf = (node: string) =>
      readChannel({ store: world.store, id: world.id, channel: node });

    expect(shapeOf(await channelOf(world.nodes.running))).toEqual(['opened s0']);

    const second = await reopened(world);
    const snapshot = await second.conversations.tree(world.id);
    const { harness } = second.conversations.get(world.id);

    // The running sub-agent was cut off: an update says it is idle, interrupted, and nothing opens again.
    expect(shapeOf(await channelOf(world.nodes.running))).toEqual(['opened s0', 'updated s1']);
    expect((await channelOf(world.nodes.running)).at(-1)).toMatchObject({
      node: { id: world.nodes.running, state: 'idle', lastOutcome: 'interrupted' },
    });
    // The idle one is as it was left.
    expect(shapeOf(await channelOf(world.nodes.idle))).toEqual(['opened s0', 'updated s1']);
    expect(snapshot.nodes.map(({ kind, state }) => `${kind} ${state}`)).toEqual([
      'agent idle',
      'agent idle',
      'agent idle',
      'service lost',
    ]);

    // New work goes on after the last entry, with the ordinals of the store.
    harness.sessions.resume(world.running.id);
    await settledOf({ conversations: second.conversations, id: world.id });
    expect(shapeOf(await channelOf(world.nodes.running))).toEqual([
      'opened s0',
      'updated s1',
      'updated s2',
    ]);
  });

  it('puts a placeholder where a tool call of the cut sub-agent never returned, once, and the next run goes on after it', async () => {
    const world = await stopped();
    const before = await historyOf({ ...world, session: world.running.id });

    await reopened(world);

    const repaired = await historyOf({ ...world, session: world.running.id });

    expect(before).toHaveLength(2);
    expect(repaired).toHaveLength(3);
    expect(repaired.at(-1)).toMatchObject({
      role: 'tool',
      toolCallId: CALL,
      isError: true,
      content: INTERRUPTED_CALL,
    });
    // The idle one needed no repair.
    expect(await historyOf({ ...world, session: world.idle.id })).toHaveLength(2);

    // Reopened again, it finds a history that is valid: nothing is added.
    const second = await reopened(world);

    await second.conversations.close(world.id);
    await reopened(world);
    expect(await historyOf({ ...world, session: world.running.id })).toEqual(repaired);
  });

  it('does not go on with a sub-agent whose stored history cannot be read, and says which: it ends as it would have, and the reopen still succeeds', async () => {
    const store = new FlakyHistory();
    const world = await stopped(store);
    const problems: StoredChannelsProblem[] = [];

    store.broken = world.running.id;

    const { harness } = (
      await reopened({ ...world, onProblem: (p) => problems.push(p) })
    ).conversations.get(world.id);

    // The unreadable one is lost, as a running sub-agent was before; the others go on.
    expect(revivedOf({ harness, world })).toEqual({
      running: 'interrupted',
      idle: 'idle',
      taken: [world.idle.id],
    });
    expect(problems.filter(({ kind }) => kind === 'agent_history_unreadable')).toEqual([
      { id: world.id, kind: 'agent_history_unreadable', session: world.running.id },
    ]);
  });

  it('writes nothing the second time it is reopened: the tree, the agents’ channels and their histories stay as they were', async () => {
    const world = await stopped();
    const first = await reopened(world);
    const snapshot = async (host: typeof first) => ({
      tree: await storedTreeOf({ ...world, harness: host.conversations.get(world.id).harness }),
      running: shapeOf(await readChannel({ ...world, channel: world.nodes.running })),
      idle: shapeOf(await readChannel({ ...world, channel: world.nodes.idle })),
      main: shapeOf(await readChannel({ ...world, channel: world.nodes.main })),
    });
    const afterFirst = await snapshot(first);

    await first.conversations.close(world.id);

    const second = await reopened(world);

    expect(await snapshot(second)).toEqual(afterFirst);
  });
});

describe('reopening a conversation whose sub-agent was continued after its report was delivered', () => {
  /**
   * A sub-agent whose first run was reported to the main agent (the notice is in its history) and
   * whose second, started by a message, was cut off by the stop.
   */
  async function continuedAgent() {
    const store = new MemoryConversationStore();
    const { id, conversations } = await ranOnePrompt(store);
    const { harness } = conversations.get(id);
    const { sessions, mainSession } = harness;

    sessions.resume(mainSession.id);

    const agent = sessions.startChild({
      parentId: mainSession.id,
      startedByCall: callIdSchema.parse('call-continued'),
      title: 'continued',
    });

    await store.history({ id, session: agent.id }).append(
      [task(1), reply('first findings'), task(2), cutCall()].map((entry, seq) => ({
        seq,
        entry,
      })),
    );
    await settledOf({ conversations, id });

    const info = sessions.get(agent.id);
    const logged = (await readHistoryEntries(store.history({ id }))).length;

    // The first run's report reached the main history before the second began.
    await store.history({ id }).append([
      {
        seq: logged,
        entry: historyMessageSchema.parse({
          role: 'notice',
          at: 9,
          notice: {
            kind: 'agent-report',
            outcome: 'completed',
            report: 'first findings',
            context: { reason: 'wait', startedAt: 2, durationMs: 1, userMessagesSinceStart: 0 },
            agent: { ...info, state: 'idle', lastOutcome: 'completed' },
          },
        }),
      },
    ]);

    return { store, id, agent };
  }

  const reports = (messages: readonly HistoryMessage[]) =>
    messages.flatMap((message) =>
      message.role === 'notice' && message.notice.kind === 'agent-report' ? [message.notice] : [],
    );

  it('owes the report of the run that was cut off: an interrupted one, with no report text, after the one delivered', async () => {
    const { store, id } = await continuedAgent();
    const { conversations } = await reopened({ store, id });
    const owed = reports(conversations.messages(id));

    expect(owed).toMatchObject([
      { outcome: 'completed', report: 'first findings' },
      { outcome: 'interrupted', report: '' },
    ]);
    expect(owed[1] && 'taskId' in owed[1]).toBe(false);
  });

  it('owes the report of a run cut off again after it was continued from a first reopen: cut, owed, continue, cut again', async () => {
    const { store, id, agent } = await continuedAgent();
    const firstHost = await reopened({ store, id });
    const { sessions } = firstHost.conversations.get(id).harness;

    expect(reports(firstHost.conversations.messages(id))).toHaveLength(2);

    // The agent is continued (run three) and the process stops again with a tool call unanswered.
    const logged = await historyOf({ store, id, session: agent.id });
    const second: HistoryMessage = {
      role: 'assistant',
      content: '',
      toolCalls: [{ id: callIdSchema.parse('c2'), name: 'read_file', input: {} }],
      at: 4,
    };

    await store
      .history({ id, session: agent.id })
      .append([task(3), second].map((entry, offset) => ({ seq: logged.length + offset, entry })));
    sessions.resume(agent.id);
    await settledOf({ conversations: firstHost.conversations, id });

    const secondHost = await reopened({ store, id });

    expect(reports(secondHost.conversations.messages(id))).toMatchObject([
      { outcome: 'completed', report: 'first findings' },
      { outcome: 'interrupted', report: '' },
      { outcome: 'interrupted', report: '' },
    ]);
  });

  it('owes it once: logged after the history, so a reopen again finds both delivered and adds nothing', async () => {
    const { store, id } = await continuedAgent();
    const first = await reopened({ store, id });

    await first.conversations.close(id);

    const second = await reopened({ store, id });

    expect(reports(second.conversations.messages(id))).toHaveLength(2);
    expect(reports(await readHistoryEntries(store.history({ id })))).toHaveLength(2);
  });
});
