import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { Provider } from '@sheavly/core/provider/provider.types';
import type { Tool } from '@sheavly/core/tool/tool.types';
import { defineTool } from '@sheavly/core/tool/tool.utils';
import { runSession } from '@sheavly/loop/stream-agent/stream-agent.helper';
import type { ApprovalUpdate } from '@sheavly/runtime/approvals/approvals.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { createSubAgentTool } from '@sheavly/tools/sub-agent/sub-agent.tool';
import { registryScopes } from '@sheavly/tools/testing/registry-scopes.fake';
import {
  calls,
  routedProvider,
  say,
  toolCall,
} from '@sheavly/testing/provider/routed-provider.fake';
import { until } from '@sheavly/testing/wait/until.fake';
import type { Harness } from '../../host/host.types.js';
import { scriptedConversations } from '../../testing/conversations.fake.js';
import type { Conversations } from '../conversations.service.js';

// An approval that waits has to end with what asked it: the conversation closing, the run being
// stopped, or the sub-agent that asked ending. Each is announced as `approval_cancelled`, the
// awaiting tool call ends, and a late answer is refused. Nothing resolves one but its own answer.

/**
 * A tool that asks the user and returns what they said, as a run's own tools do. The harness it
 * asks through exists only once its conversation does, so it is handed over in `holder`.
 */
function askingTool(holder: { approvals?: Harness['approvals'] }) {
  return defineTool({
    name: 'ask',
    description: 'Asks the user before it runs',
    inputSchema: z.object({}),
    execute: async ({ context, signal }) => {
      if (!holder.approvals) throw new Error('the harness is not built yet');

      const response = await holder.approvals.request({
        callId: context.callId,
        sessionId: context.session?.id,
        tool: 'ask',
        command: 'rm -rf build',
        concerns: [],
        signal,
      });

      return response.decision;
    },
  });
}

/** The event types a run gives, once it ends. */
async function typesOfRun(events: AsyncIterable<{ type: string }>): Promise<string[]> {
  const seen: string[] = [];

  for await (const event of events) seen.push(event.type);

  return seen;
}

/** A conversation whose prompt `go` has an `ask` waiting for the user, with a UI attached to hear it. */
async function waitingOnApproval(params: {
  provider: Provider;
  toolsOf: (params: { harness: Harness; ask: Tool }) => Tool[];
}) {
  const holder: { approvals?: Harness['approvals'] } = {};
  const ask = askingTool(holder);
  const { conversations } = scriptedConversations({
    replies: [],
    provider: params.provider,
    tools: (harness) => params.toolsOf({ harness, ask }),
  });
  const id = await conversations.start();
  const live = conversations.get(id);
  const { approvals } = live.harness;
  const updates: ApprovalUpdate[] = [];

  holder.approvals = approvals;
  approvals.subscribe((update) => updates.push(update));

  const { events } = await conversations.send({ id, prompt: { text: 'go' } });
  const ended = typesOfRun(events);

  await until(() => approvals.pending().length === 1);

  const [asked] = approvals.pending();

  if (!asked) throw new Error('the approval did not wait');

  return { conversations, id, live, approvals, updates, ended, asked };
}

type World = Awaited<ReturnType<typeof waitingOnApproval>>;

/** The main agent calls `ask` itself. */
const askedByMain = () =>
  waitingOnApproval({
    provider: routedProvider({
      go: [calls(toolCall({ id: 'c1', name: 'ask', input: {} })), say('x')],
    }),
    toolsOf: ({ ask }) => [ask],
  });

/** The main agent starts a sub-agent, and the sub-agent calls `ask`: the approval is the child's. */
function askedByChild() {
  const provider = routedProvider({
    go: [
      calls(toolCall({ id: 'p1', name: 'start_agent', input: { title: 'Kid', task: 'ask it' } })),
      say('ok'),
    ],
    'ask it': [calls(toolCall({ id: 'k1', name: 'ask', input: {} })), say('asked')],
  });

  return waitingOnApproval({
    provider,
    toolsOf: ({ harness, ask }) => [
      createSubAgentTool({
        scopes: registryScopes({
          sessions: harness.sessions,
          tasks: harness.tasks,
          runAgent: runSession,
        }),
        provider,
        tools: [ask],
      }),
    ],
  });
}

/** It was announced and then cancelled; nothing else was said, and no answer can reach it now. */
function expectCancelledAndRefused(world: World) {
  const { approvals, asked, updates } = world;

  expect(updates.map((update) => update.type)).toEqual([
    'approval_requested',
    'approval_cancelled',
  ]);
  expect(approvals.state(asked.id)).toBe('cancelled');
  expect(approvals.pending()).toEqual([]);
  expect(() => approvals.respond({ id: asked.id, response: { decision: 'approve' } })).toThrow(
    expect.objectContaining({ reason: 'unknown_id' }),
  );
}

type Close = (conversations: Conversations, id: ConversationId) => Promise<void>;

const closers: [string, Close][] = [
  ['Conversations.close', (conversations, id) => conversations.close(id)],
  ['Conversations.closeAll', (conversations) => conversations.closeAll()],
];

describe('an approval that waits while its conversation closes', () => {
  it.each(closers)(
    'is cancelled by %s, and the tool call that awaited it ends',
    async (_name, close) => {
      const world = await askedByMain();

      await close(world.conversations, world.id);

      expect(await world.ended).toContain('done');
      expectCancelledAndRefused(world);
    },
  );
});

describe('an approval that waits while its run is stopped', () => {
  it('is cancelled by stop, and the prompt ends', async () => {
    const world = await askedByMain();

    world.conversations.stop(world.id);

    expect(await world.ended).toContain('done');
    expectCancelledAndRefused(world);
    await world.conversations.close(world.id);
  });
});

describe('an approval a sub-agent waits on', () => {
  it('is asked under the child’s session, and is cancelled when the child is stopped', async () => {
    const world = await askedByChild();
    const { tasks, mainSession } = world.live.harness;
    const [task] = tasks.list();
    const node = task && tasks.nodeIdOf(task.id);

    expect(world.asked.sessionId).toBeDefined();
    expect(world.asked.sessionId).not.toBe(mainSession.id);

    if (!node) throw new Error('the child has no node');

    await world.conversations.cancelNode({ id: world.id, node });

    expectCancelledAndRefused(world);
    world.conversations.stop(world.id);
    await world.ended;
    await world.conversations.close(world.id);
  });

  it('is cancelled when the parent conversation closes', async () => {
    const world = await askedByChild();

    await world.conversations.close(world.id);
    await world.ended;

    expectCancelledAndRefused(world);
  });
});
