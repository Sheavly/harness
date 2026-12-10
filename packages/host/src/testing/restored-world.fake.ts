import { readHistoryEntries } from '@sheavly/core/store/history-log.helper';
import type { HistoryMessage } from '@sheavly/protocol/history/history.types';
import { callIdSchema, messageIdSchema } from '@sheavly/protocol/message/message.validator';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { SessionId } from '@sheavly/protocol/session/session.types';
import { startRunningService } from '@sheavly/runtime/testing/tree-actions.fake';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import type { StoredChannelsProblem } from '../conversations/conversations.types.js';
import { say, scriptedConversations } from './conversations.fake.js';
import { ranOnePrompt, settledOf } from './stored-conversation.fake.js';

export const CALL = callIdSchema.parse('c1');

/** A user message that starts a run of a sub-agent: it has an `id`. */
export const task = (n: number): HistoryMessage => ({
  role: 'user',
  id: messageIdSchema.parse(`00000000-0000-4000-8000-00000000000${String(n)}`),
  content: `task ${String(n)}`,
  at: n,
});

export const reply = (content: string): HistoryMessage => ({
  role: 'assistant',
  content,
  toolCalls: [],
  at: 3,
});

/** An assistant turn that asked for a tool and never got its result: a run cut off. */
export const cutCall = (): HistoryMessage => ({
  role: 'assistant',
  content: '',
  toolCalls: [{ id: CALL, name: 'read_file', input: {} }],
  at: 3,
});

/**
 * A conversation a process left mid-run: its main agent running, a sub-agent that had finished a
 * run and stayed idle, one still running a tool call, and a service. The agents' histories are
 * stored as the keeper stores them.
 */
export async function stopped(store: MemoryConversationStore = new MemoryConversationStore()) {
  const { id, conversations } = await ranOnePrompt(store);
  const { harness } = conversations.get(id);
  const { sessions, mainSession } = harness;

  sessions.resume(mainSession.id);

  const start = (title: string) =>
    sessions.startChild({
      parentId: mainSession.id,
      startedByCall: callIdSchema.parse(`call-${title}`),
      title,
    });
  const idle = start('idle one');
  const running = start('running one');

  await store
    .history({ id, session: idle.id })
    .append([task(1), reply('findings')].map((entry, seq) => ({ seq, entry })));
  await store
    .history({ id, session: running.id })
    .append([task(2), cutCall()].map((entry, seq) => ({ seq, entry })));
  sessions.idle({ id: idle.id, outcome: 'completed' });
  startRunningService(harness);
  await settledOf({ conversations, id });

  return {
    store,
    id,
    harness,
    idle,
    running,
    nodes: {
      main: sessions.nodeIdOf(mainSession.id) ?? '',
      idle: sessions.nodeIdOf(idle.id) ?? '',
      running: sessions.nodeIdOf(running.id) ?? '',
    },
  };
}

/**
 * A new host on the store, as a restarted server has, with the conversation reopened.
 * `onProblem` hears what the reopen found wrong with the stored channels.
 */
export async function reopened(params: {
  store: MemoryConversationStore;
  id: ConversationId;
  onProblem?: (problem: StoredChannelsProblem) => void;
}) {
  const host = scriptedConversations({
    store: params.store,
    replies: [say('two')],
    ...(params.onProblem && { onStoredChannelsProblem: params.onProblem }),
  });

  await host.conversations.reopen(params.id);
  await settledOf({ conversations: host.conversations, id: params.id });

  return host;
}

export const historyOf = (params: {
  store: MemoryConversationStore;
  id: ConversationId;
  session: SessionId;
}) => readHistoryEntries(params.store.history({ id: params.id, session: params.session }));

/**
 * What a reopen of `world` (from `stopped`) made of its two sub-agents: the state each session
 * has, and which of them are left for an extension to take over.
 */
export function revivedOf(params: {
  harness: Awaited<ReturnType<typeof stopped>>['harness'];
  world: Awaited<ReturnType<typeof stopped>>;
}) {
  const { harness, world } = params;

  return {
    running: harness.sessions.get(world.running.id)?.state,
    idle: harness.sessions.get(world.idle.id)?.state,
    taken: harness.sessions.takeRestoredAgents().map(({ id }) => id),
  };
}
