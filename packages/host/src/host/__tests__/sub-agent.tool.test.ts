import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { defineHook } from '@sheavly/core/hook/hook.utils';
import type { Hook } from '@sheavly/core/hook/hook.types';
import type { Provider } from '@sheavly/core/provider/provider.types';
import type { StreamEvent } from '@sheavly/core/message/message.types';
import { defineTool } from '@sheavly/core/tool/tool.utils';
import { runSession } from '@sheavly/loop/stream-agent/stream-agent.helper';
import { SessionRegistry } from '@sheavly/runtime/sessions/sessions.service';
import { TaskRegistry } from '@sheavly/runtime/tasks/tasks.service';
import { createSubAgentTool } from '@sheavly/tools/sub-agent/sub-agent.tool';
import { registryScopes } from '@sheavly/tools/testing/registry-scopes.fake';
import type { RunWithRegistries } from '@sheavly/tools/testing/registry-scopes.types';
import {
  calls,
  routedProvider,
  say,
  toolCall,
} from '@sheavly/testing/provider/routed-provider.fake';
import { startDeepestSession } from '@sheavly/runtime/testing/sessions.fake';
import { until } from '@sheavly/testing/wait/until.fake';
import type { Script } from '@sheavly/testing/provider/provider.types';
import type { SessionInfo } from '@sheavly/protocol/session/session.types';
import type { SessionUpdate } from '@sheavly/runtime/sessions/sessions.types';
import type { TaskInfo } from '@sheavly/protocol/task/task.types';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';

const callId = callIdSchema.parse('c');

/** Resolves when `signal` aborts: a model call that hangs until the run is cancelled. */
const untilAborted = (signal: AbortSignal) =>
  new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }));

const call = (id: string, name: string, input: Record<string, unknown>) =>
  toolCall({ id, name, input });
const toolUse: StreamEvent = { type: 'done', stopReason: 'tool_use' };

/**
 * Every session as its last update showed it, in the order they started. A delivered sub-agent is
 * released from the registry, so what a test checks about one is read from what was announced.
 */
function lastSeen(updates: SessionUpdate[]): SessionInfo[] {
  const seen = new Map<string, SessionInfo>();

  for (const { session } of updates) seen.set(session.id, session);

  return [...seen.values()];
}

/** A main session with `start_agent`, like a host would wire it. */
function setup(params: {
  scripts: Record<string, Script[]>;
  hooks?: Parameters<typeof createSubAgentTool>[0]['hooks'];
  runAgent?: RunWithRegistries;
}) {
  const sessions = new SessionRegistry();
  const tasks = new TaskRegistry();
  const updates: SessionUpdate[] = [];

  sessions.subscribe((update) => updates.push(update));

  // A delivered task is released, so what a test checks about its end is kept as it happens.
  const ended: TaskInfo[] = [];

  tasks.observe(({ update }) => {
    if (update.type === 'task_ended') ended.push(update.task);
  });

  const provider = routedProvider(params.scripts);
  const main = sessions.startMain({ title: 'Main' });
  const tool = createSubAgentTool({
    scopes: registryScopes({ sessions, tasks, runAgent: params.runAgent ?? runSession }),
    provider,
    tools: [],
    ...(params.hooks && { hooks: params.hooks }),
  });
  /** Runs the main session on `content` until its sub-agents finish. */
  const run = (content: string, hooks: Hook[] = []) =>
    runSession({
      provider,
      tools: [tool],
      hooks,
      messages: [{ role: 'user', content }],
      tasks,
      session: { registry: sessions, ref: main },
    });

  return { sessions, tasks, ended, updates, provider, main, tool, run };
}

describe('start_agent', () => {
  it('runs a sub-agent in its own session linked to the parent, and returns its reply', async () => {
    const { sessions, updates, main, run } = setup({
      scripts: {
        'Do the thing': [
          calls(call('m1', 'start_agent', { title: 'Helper', task: 'Help out' })),
          say('All done.'),
        ],
        'Help out': [
          calls(call('s1', 'report_status', { status: 'reading files, reading core package' })),
          say('Helped.'),
        ],
      },
    });

    const { reason, messages } = await run('Do the thing');

    const [helper] = lastSeen(updates).filter(
      (session) => 'parentId' in session && session.parentId === main.id,
    );

    expect(reason).toBe('completed');
    expect(helper && sessions.isReleased(helper.id)).toBe(true);
    expect(helper).toMatchObject({
      title: 'Helper',
      parentId: main.id,
      // The call, in the main session's history, that started it: where a UI puts its card.
      startedByCall: 'm1',
      rootId: main.id,
      depth: 2,
      state: 'completed',
      status: 'reading files, reading core package',
    });
    expect(helper?.id).not.toBe(main.id);
    // The parent was handed the sub-agent's report as typed data: who it is, how it ended, and
    // what it wrote, whole.
    const notice = messages.find((m) => m.role === 'notice');

    expect(notice?.role === 'notice' && notice.notice).toMatchObject({
      kind: 'agent-report',
      agent: { id: helper?.id, title: 'Helper', parentId: main.id, depth: 2 },
      outcome: 'completed',
      report: 'Helped.',
    });
    expect(sessions.get(main.id)?.state).toBe('completed');
  });

  it('nests three levels deep, and refuses a fourth (no start_agent at depth 3)', async () => {
    const seenTools: Record<string, string[]> = {};
    const record =
      (task: string): Script =>
      (request) => {
        seenTools[task] = request.tools.map((t) => t.name).sort();

        return [];
      };
    const { sessions, updates, run } = setup({
      scripts: {
        Main: [calls(call('a', 'start_agent', { title: 'Level 2', task: 'L2' })), say('main done')],
        L2: [
          (r) => [
            ...record('L2')(r),
            call('b', 'start_agent', { title: 'Level 3', task: 'L3' }),
            toolUse,
          ],
          say('l2 done'),
        ],
        L3: [
          (r) => [
            ...record('L3')(r),
            { type: 'text_delta', text: 'l3 done' },
            { type: 'done', stopReason: 'end_turn' },
          ],
        ],
      },
    });

    await run('Main');

    const levels = lastSeen(updates).map((s) => [s.title, s.depth, s.state]);

    expect(levels).toEqual([
      ['Main', 1, 'completed'],
      ['Level 2', 2, 'completed'],
      ['Level 3', 3, 'completed'],
    ]);
    expect(seenTools.L2).toContain('start_agent');
    expect(seenTools.L3).toEqual(['report_status']); // depth 3: cannot start sub-agents
    const [level3] = lastSeen(updates).filter((s) => s.depth === 3);

    if (!level3) throw new Error('No session reached depth 3');
    // Each delivered sub-agent was released by the session that started it; only Main is left.
    expect(sessions.list().map((s) => s.title)).toEqual(['Main']);
    expect(sessions.isReleased(level3.id)).toBe(true);
  });

  it('refuses start_agent called by a session at the depth cap', async () => {
    const sessions = new SessionRegistry();
    const tasks = new TaskRegistry();
    const three = startDeepestSession(sessions);
    const tool = createSubAgentTool({
      scopes: registryScopes({ sessions, tasks, runAgent: runSession }),
      provider: routedProvider({}),
      tools: [],
    });

    await expect(
      tool.execute({
        input: { title: 'Level 4', task: 'too deep' },
        signal: new AbortController().signal,
        context: { callId, description: 'd', session: three },
      }),
    ).rejects.toThrow('Sub-agents nest at most 3 levels');
    expect(sessions.list()).toHaveLength(3);
    expect(tasks.list()).toHaveLength(0);
  });

  it('streams status reports live, in order, from the sub-agent itself', async () => {
    const { ended, updates, main, run } = setup({
      scripts: {
        Main: [calls(call('m', 'start_agent', { title: 'Worker', task: 'Work' })), say('ok')],
        Work: [
          calls(call('1', 'report_status', { status: 'reading files, reading core package' })),
          calls(call('2', 'report_status', { status: 'editing core package' })),
          calls(call('3', 'report_status', { status: 'updating ESLint rules' })),
          say('done'),
        ],
      },
    });

    await run('Main');

    const worker = lastSeen(updates).find(
      (session) => 'parentId' in session && session.parentId === main.id,
    );
    const statuses = updates
      .filter((u) => u.type === 'session_status' && u.session.id === worker?.id)
      .map((u) => u.session.status);

    expect(statuses).toEqual([
      'reading files, reading core package',
      'editing core package',
      'updating ESLint rules',
    ]);
    // The parent can see them too, in the task's output.
    expect(ended[0]?.output).toContain('[status] editing core package');
  });

  it('gives sub-agents only the hooks the parent chose, each with its own sessionStart', async () => {
    const log: string[] = [];
    const parentOnly = defineHook({
      name: 'parent-only',
      sessionStart: async () => void log.push('parent-only'),
    });
    const forChildren = defineHook({
      name: 'for-children',
      sessionStart: async ({ addContext }) => {
        log.push('for-children');
        addContext('child rule');
      },
    });
    const { run } = setup({
      hooks: [forChildren],
      scripts: {
        Main: [calls(call('m', 'start_agent', { title: 'Child', task: 'Child task' })), say('ok')],
        'Child task': [
          (request) => {
            log.push(`child saw: ${request.messages.map((m) => m.content).join(' | ')}`);

            return [{ type: 'done', stopReason: 'end_turn' }];
          },
        ],
      },
    });

    await run('Main', [parentOnly]);

    expect(log).toEqual(['parent-only', 'for-children', 'child saw: Child task | child rule']);
  });

  it('starts a sub-agent from a task the parent wrote, never marked as the user’s', async () => {
    let origin: unknown = 'not seen';
    const seesTask = defineHook({
      name: 'sees-task',
      sessionStart: async ({ messages }) => {
        origin = messages.find((m) => m.role === 'user' && m.content === 'Child task');
      },
    });
    const { run } = setup({
      hooks: [seesTask],
      scripts: {
        Main: [calls(call('m', 'start_agent', { title: 'Child', task: 'Child task' })), say('ok')],
        'Child task': [say('done')],
      },
    });

    await run('Main');

    // The task has an id (the child's own work is asked for by it) but a hook that acts on what the
    // user said, like the repo's issue registration, must not take it for that.
    expect(origin).toHaveProperty('id');
    expect(origin).not.toHaveProperty('origin');
  });

  it('gives sub-agents the sub-agent rules as system instructions', async () => {
    let instructions = '';
    const { run } = setup({
      scripts: {
        Main: [calls(call('m', 'start_agent', { title: 'Child', task: 'Child task' })), say('ok')],
        'Child task': [
          (request) => {
            instructions = request.instructions ?? '';

            return [{ type: 'done', stopReason: 'end_turn' }];
          },
        ],
      },
    });

    await run('Main');

    expect(instructions).toMatch(/^# Sub-agent role/);
    expect(instructions).toContain('report_status');
  });

  it('cancelling the task stops the sub-agent and ends its session as interrupted', async () => {
    const sessions = new SessionRegistry();
    const tasks = new TaskRegistry();
    const main = sessions.startMain({ title: 'Main' });
    const hanging: Provider = {
      async *stream(request) {
        await untilAborted(request.signal);
        yield* [];
      },
    };
    const tool = createSubAgentTool({
      scopes: registryScopes({ sessions, tasks, runAgent: runSession }),
      provider: hanging,
      tools: [],
    });

    await tool.execute({
      input: { title: 'Slow', task: 'wait forever' },
      signal: new AbortController().signal,
      context: { callId, description: 'd', session: main },
    });
    const [task] = tasks.list();

    if (!task) throw new Error('start_agent started no task');
    await tasks.cancel(task.id);

    expect(tasks.get(task.id)?.status).toBe('cancelled');
    expect(sessions.children(main.id)[0]).toMatchObject({ state: 'interrupted' });
  });

  it('gives every sub-agent the task tools when the run says its tools start work, even at the depth cap', async () => {
    const sessions = new SessionRegistry();
    const tasks = new TaskRegistry();
    const seenTools: string[][] = [];
    const root = sessions.startMain({ title: 'Main' });
    const main = sessions.startChild({ parentId: root.id, startedByCall: callId, title: 'L2' });
    const provider: Provider = {
      async *stream(request) {
        seenTools.push(request.tools.map((t) => t.name).sort());
        yield { type: 'text_delta', text: 'ok' };
        yield { type: 'done', stopReason: 'end_turn' };
      },
    };
    const tool = createSubAgentTool({
      scopes: registryScopes({ sessions, tasks, runAgent: runSession }),
      provider,
      tools: [
        defineTool({
          name: 'shell',
          description: 's',
          inputSchema: z.object({}),
          execute: async () => '',
        }),
      ],
      withTaskTools: true,
    });

    await tool.execute({
      input: { title: 'Deep', task: 'run git' },
      signal: new AbortController().signal,
      context: { callId, description: 'd', session: main },
    });
    await tasks.nextSettled();

    expect(seenTools[0]).toEqual([
      'await_tasks',
      'cancel_task',
      'report_status',
      'shell',
      'task_status',
    ]);
  });

  it('cancels a command the sub-agent started with a tool that starts work when the sub-agent is cancelled', async () => {
    const sessions = new SessionRegistry();
    const tasks = new TaskRegistry();
    const main = sessions.startMain({ title: 'Main' });
    let turn = 0;
    const provider: Provider = {
      async *stream(request) {
        if (turn++ === 0) {
          yield {
            type: 'tool_call',
            call: {
              id: callIdSchema.parse('b1'),
              name: 'bg',
              input: { description: 'start it' },
            },
          };
          yield { type: 'done', stopReason: 'tool_use' };

          return;
        }

        // The sub-agent waits for its next turn until it is cancelled.
        await untilAborted(request.signal);
        yield* [];
      },
    };
    const tool = createSubAgentTool({
      scopes: registryScopes({ sessions, tasks, runAgent: runSession }),
      provider,
      tools: [
        defineTool({
          name: 'bg',
          description: 'Starts a background command that runs until cancelled',
          inputSchema: z.object({}),
          execute: async () => {
            tasks.start({
              command: 'sleep',
              description: 'sleeps',
              run: ({ signal }) =>
                new Promise((resolve) =>
                  signal.addEventListener('abort', () => resolve({ exitCode: 1 }), {
                    once: true,
                  }),
                ),
            });

            return 'started';
          },
        }),
      ],
      withTaskTools: true,
    });

    await tool.execute({
      input: { title: 'Runner', task: 'start it' },
      signal: new AbortController().signal,
      context: { callId, description: 'd', session: main },
    });
    await until(() => tasks.list().length === 1);

    const [parentTask] = tasks.list();

    if (!parentTask) throw new Error('start_agent started no task');
    await tasks.cancel(parentTask.id);

    // Its command belonged to the sub-agent, not to the parent: it ends with the sub-agent.
    expect(tasks.list().map((task) => task.status)).toEqual(['cancelled']);
    expect(tasks.list()).toHaveLength(1);
  });

  it('fails the task with the reason when the sub-agent did not finish, with no report', async () => {
    const { tasks, ended, run } = setup({
      scripts: {
        'Do the thing': [
          calls(call('m1', 'start_agent', { title: 'Helper', task: 'Help out' })),
          say('All done.'),
        ],
      },
      // A run cut off before it finished: its last message is work in progress, not a report.
      runAgent: () =>
        Promise.resolve({
          reason: 'context_window_exceeded',
          messages: [{ role: 'assistant', content: 'half a thought', toolCalls: [] }],
        }),
    });

    await run('Do the thing');

    const [task] = ended;

    if (!task) throw new Error('start_agent started no task');

    expect(task.status).toBe('failed');
    expect(task.error).toContain('context_window_exceeded');
    expect(task.output).not.toContain('half a thought');
    expect(tasks.report(task.id)).toBeUndefined();
  });
});

describe('report_status', () => {
  it('refuses to run outside a session', async () => {
    const sessions = new SessionRegistry();
    const { createReportStatusTool } = await import('@sheavly/tools/sub-agent/report-status.tool');
    const tool = createReportStatusTool({ children: sessions });

    await expect(
      tool.execute({
        input: { status: 'x' },
        signal: new AbortController().signal,
        context: { callId, description: 'd' },
      }),
    ).rejects.toThrow('only works inside an agent session');
  });
});

describe('main sessions', () => {
  it('a run without a session gets its own main session id on done', async () => {
    const { streamAgent } = await import('@sheavly/loop/stream-agent/stream-agent.helper');
    const ids: string[] = [];

    for (let i = 0; i < 2; i++) {
      for await (const event of streamAgent({
        provider: routedProvider({ hi: [say('hello')] }),
        tools: [
          defineTool({
            name: 'noop',
            description: 'n',
            inputSchema: z.object({}),
            execute: async () => '',
          }),
        ],
        messages: [{ role: 'user', content: 'hi' }],
      })) {
        if (event.type === 'done') {
          expect(event.session).toMatchObject({ depth: 1, rootId: event.session.id });
          ids.push(event.session.id);
        }
      }
    }

    expect(ids[0]).not.toBe(ids[1]);
  });
});
