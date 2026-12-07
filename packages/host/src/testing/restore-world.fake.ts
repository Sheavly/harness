import { callIdSchema, messageIdSchema } from '@sheavly/protocol/message/message.validator';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { RunOutcome, SessionId } from '@sheavly/protocol/session/session.types';
import type { TokenUsage } from '@sheavly/protocol/usage/usage.types';
import type { ConversationStore } from '@sheavly/core/store/store.types';
import { startControlledTask } from '@sheavly/runtime/testing/controlled-task.fake';
import { startRunningService } from '@sheavly/runtime/testing/tree-actions.fake';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import type { Harness } from '../host/host.types.js';
import { ranOnePrompt } from './stored-conversation.fake.js';

const MESSAGE = messageIdSchema.parse('00000000-0000-4000-8000-0000000000a1');

const tokens = (inputTokens: number): TokenUsage => ({
  inputTokens,
  outputTokens: 10,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
});

/** A sub-agent a world starts: how it ends (`open`: it is left running), what it used, and its reply. */
type WorldAgent = {
  title: string;
  parent?: SessionId;
  end: RunOutcome | 'open';
  input: number;
};

/**
 * Test-only: starts a sub-agent as the loop would: it reports a status and its model usage, its
 * history holds its task and its reply, and it ends as `plan` says. Returns its session id.
 */
async function startedAgent(params: {
  store: ConversationStore;
  id: ConversationId;
  harness: Harness;
  plan: WorldAgent;
}): Promise<SessionId> {
  const { store, id, harness, plan } = params;
  const { sessions, mainSession } = harness;
  const agent = sessions.startChild({
    parentId: plan.parent ?? mainSession.id,
    startedByCall: callIdSchema.parse(`call-${plan.title}`),
    title: plan.title,
  });

  sessions.report({ id: agent.id, status: `working on ${plan.title}` });
  sessions.publish({
    sessionId: agent.id,
    event: { seq: 0, type: 'usage', usage: { tokens: tokens(plan.input) } },
  });
  await store.history({ id, session: agent.id }).append([
    { seq: 0, entry: { role: 'user', content: `task of ${plan.title}`, at: 1 } },
    {
      seq: 1,
      entry: { role: 'assistant', content: `findings of ${plan.title}`, toolCalls: [], at: 2 },
    },
  ]);

  if (plan.end !== 'open') sessions.end({ id: agent.id, state: plan.end });

  return agent.id;
}

/**
 * Test-only: runs `count` commands of the main agent to their end, one after another, and lets
 * each go as the loop does once its result is delivered. Each is a node on the tree that ends, so
 * a few more than the tree holds (`MAX_TREE_NODES`) push the oldest ended nodes out of it.
 */
async function finishedCommands(params: { harness: Harness; count: number }) {
  const { tasks } = params.harness;

  for (let started = 0; started < params.count; started += 1) {
    const command = startControlledTask({ tasks, sessionId: params.harness.mainSession.id });
    const settled = tasks.nextSettled();

    command.finish(0);
    await settled;
    tasks.takeDeliveries(params.harness.mainSession.id);
    tasks.release(command.task.id);
  }
}

/**
 * Test-only: a conversation the real runtime ran on a memory store, so its stream and its channels
 * are one run's: the main agent has answered a prompt and has a model usage and a message; its
 * sub-agents are one that ended and was released with the one under it, two that ended and were
 * not (one failed), and a task (a running service) and a queued line. `crashed` leaves the process
 * as it died: the main agent running, a sub-agent and one under it still open. `commands` is how
 * many commands that ran and ended come after the sub-agents. `nested` gives the ended `settled`
 * sub-agent a sub-agent of its own, `settled child`, that ended too. The conversation is
 * not closed, so the host that ran it is `conversations`.
 */
export async function nativeConversation(
  params: {
    crashed?: boolean;
    store?: ConversationStore;
    commands?: number;
    nested?: boolean;
  } = {},
) {
  const store = params.store ?? new MemoryConversationStore();
  const { id, conversations } = await ranOnePrompt(store);
  const { harness } = conversations.get(id);
  const { sessions, mainSession } = harness;
  const start = (plan: WorldAgent) => startedAgent({ store, id, harness, plan });

  sessions.resume(mainSession.id);
  sessions.setMessage({ sessionId: mainSession.id, messageId: MESSAGE });

  const released = await start({ title: 'released', end: 'open', input: 11 });

  await start({ title: 'released child', parent: released, end: 'completed', input: 12 });
  sessions.end({ id: released, state: 'completed' });
  const settled = await start({
    title: 'settled',
    end: params.nested ? 'open' : 'completed',
    input: 21,
  });

  if (params.nested) {
    // A sub-agent of a sub-agent: both ended and neither is released, so both have a node.
    await start({ title: 'settled child', parent: settled, end: 'completed', input: 23 });
    sessions.end({ id: settled, state: 'completed' });
  }

  await start({ title: 'failed', end: 'failed', input: 22 });
  sessions.release(released);

  if (params.crashed) {
    // A sub-agent still open under an open one, as a process that died mid-run leaves them.
    const open = await start({ title: 'open', end: 'open', input: 31 });

    await start({ title: 'open child', parent: open, end: 'open', input: 32 });
  }

  await finishedCommands({ harness, count: params.commands ?? 0 });
  startRunningService(harness);
  harness.treeChannel?.noteQueueChanged({ queued: ['later'] });
  sessions.publish({
    sessionId: mainSession.id,
    event: { seq: 0, type: 'usage', usage: { tokens: tokens(500) } },
  });

  if (!params.crashed) sessions.idle({ id: mainSession.id, outcome: 'completed' });

  await harness.nodeChannels?.flush();
  await harness.treeChannel?.flush();

  return { store, id, conversations, harness };
}
