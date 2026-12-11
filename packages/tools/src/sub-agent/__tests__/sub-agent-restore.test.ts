import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { StoreError } from '@sheavly/core/errors/store.errors';
import { defineTool } from '@sheavly/core/tool/tool.utils';
import type { HistoryMessage } from '@sheavly/protocol/history/history.types';
import { callIdSchema, messageIdSchema } from '@sheavly/protocol/message/message.validator';
import { modelIdSchema } from '@sheavly/protocol/model/model.validator';
import { NodeReader } from '@sheavly/runtime/nodes/node-reader.service';
import { SessionRegistry } from '@sheavly/runtime/sessions/sessions.service';
import { TaskRegistry } from '@sheavly/runtime/tasks/tasks.service';
import { routedProvider, say } from '@sheavly/testing/provider/routed-provider.fake';
import { toolRunner } from '@sheavly/testing/tool/tool-runner.fake';
import { until } from '@sheavly/testing/wait/until.fake';
import { createControlTool } from '../../control/control.tool.js';
import { registryScopes } from '../../testing/registry-scopes.fake.js';
import type { RunWithRegistries } from '../../testing/registry-scopes.types.js';
import { rememberRestored } from '../sub-agent-restore-run.helper.js';
import { createAgentResumes } from '../sub-agent-resumes.helper.js';
import { toolsFor } from '../sub-agent-toolset.tool.js';
import { createSubAgentTool } from '../sub-agent.tool.js';
import type { SubAgentOptions } from '../sub-agent.types.js';

const provider = routedProvider({ go: [say('done')] });
const MODEL = modelIdSchema.parse('4b1f9a52-3c5e-4a77-9d64-0e2b7f1c8a30');

let tasks: TaskRegistry;

afterEach(async () => {
  await tasks.cancelAll();
});

/** Waits for a task to exist and to have ended: the run was started by a message and is over. */
const settled = () =>
  until(() => tasks.list().length > 0 && tasks.list().every(({ status }) => status !== 'running'));

const readFile = defineTool({
  name: 'read_file',
  description: 'reads',
  inputSchema: z.object({}),
  execute: async () => 'ok',
});

/** A history a stopped process kept: a task, a call with its result, and the reply. */
const STORED: HistoryMessage[] = [
  {
    role: 'user',
    id: messageIdSchema.parse('00000000-0000-4000-8000-000000000001'),
    content: 'task',
    at: 1,
  },
  {
    role: 'assistant',
    content: '',
    toolCalls: [{ id: callIdSchema.parse('c1'), name: 'read_file', input: {} }],
    at: 2,
  },
  { role: 'tool', toolCallId: callIdSchema.parse('c1'), content: 'ok', isError: false, at: 3 },
  { role: 'assistant', content: 'findings', toolCalls: [], at: 4 },
];

/** A main session and the sub-agent `Reader` under it, as a reopened registry holds them. */
function reopenedPair() {
  const sessions = new SessionRegistry();
  const main = sessions.startMain({ title: 'Main' });
  const startedByCall = callIdSchema.parse('start');
  const child = sessions.startChild({ parentId: main.id, startedByCall, title: 'Reader' });

  return { sessions, main, child };
}

/** A reopened conversation's sub-agent, idle on `MODEL`, and what it takes to message it. */
function restoredWorld(params: {
  /** What the app shares, read afresh each time like a live getter: a function can change it. */
  tools?: SubAgentOptions['tools'] | (() => SubAgentOptions['tools']);
  selectProvider?: SubAgentOptions['selectProvider'];
  models?: SubAgentOptions['models'];
  readHistory?: () => Promise<readonly HistoryMessage[] | undefined>;
  modelStored?: boolean;
}) {
  const { sessions, main, child } = reopenedPair();

  tasks = new TaskRegistry(sessions.nodeOwners);

  if (params.modelStored !== false) {
    sessions.setModel({ id: child.id, modelId: MODEL, effort: 'high' });
  }

  sessions.idle({ id: child.id, outcome: 'completed' });

  const runs: { messages: string[]; tools: string[] }[] = [];
  const runAgent: RunWithRegistries = async ({ messages, tools, session }) => {
    runs.push({
      messages: messages.map((message) => ('content' in message ? message.content : '')),
      tools: tools.map(({ name }) => name),
    });
    session.registry.resume(session.ref.id);
    session.registry.idle({ id: session.ref.id, outcome: 'completed' });

    return { reason: 'completed', messages: [...messages, ...STORED.slice(3)] };
  };
  const scopes = registryScopes({ sessions, tasks, runAgent });
  const resumes = createAgentResumes();
  const readHistory = vi.fn(params.readHistory ?? (async () => STORED));
  const options: SubAgentOptions = {
    scopes,
    provider,
    resumes,
    get tools() {
      const shared = params.tools ?? [readFile];

      return typeof shared === 'function' ? shared() : shared;
    },
    ...(params.selectProvider && { selectProvider: params.selectProvider }),
    ...(params.models && { models: params.models }),
  };

  rememberRestored({
    options,
    restored: sessions.takeRestoredAgents().length ? [] : [child],
    readHistory,
    toolsOf: ({ own, nested, child: restored }) =>
      toolsFor({ own, nested, child: restored, startAgent: createSubAgentTool }),
  });

  const nodes = new NodeReader({ nodes: sessions.nodes, sessions, tasks });
  const control = createControlTool({
    nodes,
    sessions,
    children: scopes.children,
    taskControl: scopes.taskControl,
    resumes,
  });
  const node = sessions.nodeIdOf(child.id) ?? '';
  const message = async (text: string) => {
    const result = await toolRunner([control], main)('m1', 'control', {
      id: node,
      action: 'message',
      text,
    });

    return result.role === 'tool' && typeof result.content === 'string' ? result.content : '';
  };

  return { sessions, child, main, node, runs, readHistory, message };
}

describe('a restored idle sub-agent that is messaged', () => {
  it('runs again on its stored history, as the same node, with the message as its next prompt', async () => {
    const world = restoredWorld({});
    const answer = await world.message('and the tests?');

    await settled();

    expect(answer).toContain(world.node);
    expect(world.readHistory).toHaveBeenCalledWith({
      parent: world.main.id,
      session: world.child.id,
    });
    expect(world.runs).toHaveLength(1);
    expect(world.runs[0]?.messages).toEqual(['task', '', 'ok', 'findings', 'and the tests?']);
    expect(world.sessions.nodeIdOf(world.child.id)).toBe(world.node);
  });

  it('reads its history once and goes on from what its first run left, not from the stored copy', async () => {
    const world = restoredWorld({});

    await world.message('one');
    await settled();
    tasks.takeUnreported();
    tasks.releaseFinished(world.main.id);
    await world.message('two');
    await settled();

    expect(world.readHistory).toHaveBeenCalledTimes(1);
    expect(world.runs[1]?.messages.at(-1)).toBe('two');
    expect(world.runs[1]?.messages.length).toBeGreaterThan(world.runs[0]?.messages.length ?? 0);
  });

  it('is run on the model it was stored on: the pin is handed to the selector, never replaced', async () => {
    const selectProvider = vi.fn(() => ({ provider }));
    const world = restoredWorld({ selectProvider });

    await world.message('go on');
    await settled();

    expect(selectProvider).toHaveBeenCalledWith({ modelId: MODEL, effort: 'high' });
    expect(world.runs).toHaveLength(1);
  });

  it('is not run when the model it was stored on is gone: the answer says so, and no task starts', async () => {
    const world = restoredWorld({
      selectProvider: () => undefined,
    });
    const answer = await world.message('go on');

    expect(answer).toContain('is no longer available');
    expect(answer).toContain(MODEL);
    expect(answer).toContain('no task was started');
    expect(tasks.list()).toEqual([]);
    expect(world.runs).toEqual([]);
    // Nothing is kept of the failed attempt: it can be messaged again.
    expect(world.sessions.get(world.child.id)?.state).toBe('idle');
  });

  it.each([
    ['is not run when the model it was stored on is no longer allowed', false],
    ['is run on its stored model when that model is allowed', true],
  ])('%s: the selector is asked only when it is', async (_what, allowed) => {
    const selectProvider = vi.fn(() => ({ provider }));
    const world = restoredWorld({
      selectProvider,
      models: { names: [], select: () => undefined, allows: (id) => allowed && id === MODEL },
    });
    const answer = await world.message('go on');

    // A refused message starts no task, so there is nothing to settle.
    if (allowed) await settled();

    expect(selectProvider).toHaveBeenCalledTimes(allowed ? 1 : 0);
    expect(world.runs).toHaveLength(allowed ? 1 : 0);
    expect(answer.includes('is not one a sub-agent may run on here now')).toBe(!allowed);
    expect(world.sessions.get(world.child.id)?.state).toBe('idle');
  });

  it('is judged against the allowed models even when the app has no selector, and refused', async () => {
    const world = restoredWorld({
      models: { names: [], select: () => undefined, allows: () => false },
    });
    const answer = await world.message('go on');

    expect(answer).toContain('is not one a sub-agent may run on here now');
    expect(world.runs).toEqual([]);
  });

  it('is not run on a restriction when no model was stored for it, with or without a selector', async () => {
    for (const selectProvider of [undefined, () => ({ provider })]) {
      const world = restoredWorld({
        ...(selectProvider && { selectProvider }),
        modelStored: false,
        models: { names: [], select: () => undefined, allows: () => true },
      });
      const answer = await world.message('go on');

      expect(answer).toContain('no model was stored');
      expect(world.runs).toEqual([]);
    }
  });

  it('is not run when a tool its history called is gone: the answer names the tool, and no task starts', async () => {
    const world = restoredWorld({ tools: [] });
    const answer = await world.message('go on');

    expect(answer).toContain('read_file');
    expect(answer).toContain('no longer available');
    expect(answer).toContain('no task was started');
    expect(tasks.list()).toEqual([]);
    expect(world.runs).toEqual([]);
  });

  it('is not run when its stored history cannot be read, and the answer does not repeat why', async () => {
    const world = restoredWorld({
      readHistory: () =>
        Promise.reject(
          new StoreError({ reason: 'failed', message: '/home/user/secret/path is damaged' }),
        ),
    });
    const answer = await world.message('go on');

    expect(answer).toContain('stored history cannot be read');
    expect(answer).not.toContain('/home/user');
    expect(tasks.list()).toEqual([]);
  });

  it('is not run on the active model when none was stored for it', async () => {
    const selectProvider = vi.fn(() => ({ provider }));
    const world = restoredWorld({ selectProvider, modelStored: false });
    const answer = await world.message('go on');

    expect(answer).toContain('no model was stored');
    expect(selectProvider).not.toHaveBeenCalled();
    expect(tasks.list()).toEqual([]);
    expect(world.runs).toEqual([]);
  });

  it('is unavailable, without the thrown message, when the selector throws', async () => {
    const world = restoredWorld({
      selectProvider: () => {
        throw new Error('api key sk-123 is missing');
      },
    });
    const answer = await world.message('go on');

    expect(answer).toContain('is no longer available');
    expect(answer).not.toContain('sk-123');
    expect(tasks.list()).toEqual([]);
    expect(world.runs).toEqual([]);
  });

  it('ignores a tool name its history called that the loop answered as unknown', async () => {
    const hallucinated: HistoryMessage[] = [
      ...STORED.slice(0, 3),
      {
        role: 'assistant',
        content: '',
        toolCalls: [{ id: callIdSchema.parse('c2'), name: 'made_up', input: {} }],
        at: 4,
      },
      {
        role: 'tool',
        toolCallId: callIdSchema.parse('c2'),
        content: 'Unknown tool: made_up',
        isError: true,
        at: 5,
      },
      ...STORED.slice(3),
    ];
    const world = restoredWorld({ readHistory: async () => hallucinated });

    await world.message('go on');
    await settled();

    expect(world.runs).toHaveLength(1);
  });

  it('sees a tool shared after an earlier message was refused', async () => {
    let shared: SubAgentOptions['tools'] = [];
    const world = restoredWorld({ tools: () => shared });

    expect(await world.message('one')).toContain('no longer available');

    shared = [readFile];
    await world.message('two');
    await settled();

    expect(world.runs).toHaveLength(1);
    expect(world.runs[0]?.tools).toContain('read_file');
  });

  it('is refused at the next message when a tool its history called was revoked since', async () => {
    let shared: SubAgentOptions['tools'] = [readFile];
    const world = restoredWorld({ tools: () => shared });

    await world.message('one');
    await settled();
    tasks.takeUnreported();
    tasks.releaseFinished(world.main.id);
    shared = [];

    expect(await world.message('two')).toContain('read_file');
    expect(world.runs).toHaveLength(1);
  });

  it('runs once when two messages come at the same time, and refuses the second', async () => {
    const world = restoredWorld({});
    const [first, second] = await Promise.all([world.message('one'), world.message('two')]);

    await settled();

    expect(first).toContain('Continuing');
    expect(second).toContain('already starting');
    expect(world.runs).toHaveLength(1);
    expect(tasks.list()).toHaveLength(1);
    expect(world.sessions.nodeIdOf(world.child.id)).toBe(world.node);
  });

  it('refuses a message whose sub-agent stopped being idle while its history was read', async () => {
    const gate = Promise.withResolvers<undefined>();
    const world = restoredWorld({
      readHistory: async () => {
        await gate.promise;

        return STORED;
      },
    });
    const answer = world.message('go on');

    world.sessions.resume(world.child.id);
    gate.resolve(undefined);

    expect(await answer).toContain('started another run');
    expect(tasks.list()).toEqual([]);
    expect(world.runs).toEqual([]);
  });
});
