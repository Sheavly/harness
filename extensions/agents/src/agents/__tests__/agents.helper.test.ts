import { describe, expect, it } from 'vitest';
import { runTool } from '@sheavly/core/tool/tool.helper';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import { taskIdSchema } from '@sheavly/protocol/task/task.validator';
import type { HistoryMessage } from '@sheavly/protocol/history/history.types';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import type { SessionInfo } from '@sheavly/protocol/session/session.types';
import { sessionIdSchema } from '@sheavly/protocol/session/session.validator';
import { reopenedHarnessOptions } from '@sheavly/host/testing/reopened-options.fake';
import { until } from '@sheavly/testing/wait/until.fake';
import { ExtensionHost } from '@sheavly/extension/host/extension-host.service';
import { readManifest } from '@sheavly/extension/manifest/manifest.helper';
import { fakeExtension, fakeHook, fakeTool } from '@sheavly/extension/testing/extension.fake';
import type { HistoryAccess, RunLoop } from '@sheavly/host/run-services/run-services.types';
import { MemoryOutputStore } from '@sheavly/testing/store/memory-output.fake';
import { createAgentsExtension } from '../agents.helper.js';
import { SubAgentShareError } from '../../errors/agents.errors.js';
import {
  activateAgents as activate,
  sharingExtension,
  startedWith,
} from '../../testing/agents-run.fake.js';
import type { SubAgentScope } from '../agents.types.js';
import { SUB_AGENTS } from '../agents.utils.js';

/** Stored histories that hold nothing: enough for the extension to offer its history tools. */
const emptyHistories: HistoryAccess = {
  logOf: () => ({
    append: () => Promise.resolve(),
    async *read() {
      yield* [];
    },
  }),
};

const MAIN = sessionIdSchema.parse('main');
const AGENT = sessionIdSchema.parse('agent');
const STORED: HistoryMessage[] = [
  { role: 'user', content: 'task', at: 1 },
  { role: 'assistant', content: 'findings', toolCalls: [], at: 2 },
];

/** A reopened conversation whose sub-agent `agent` was idle, with `STORED` as its history. */
function reopenedWorld(historyOf: HistoryAccess | undefined = storedHistories(STORED)) {
  const main: SessionInfo = {
    id: MAIN,
    rootId: MAIN,
    depth: 1,
    title: 'Main',
    state: 'idle',
    lastOutcome: 'completed',
    startedAt: 1,
  };
  const agent: SessionInfo = {
    id: AGENT,
    parentId: MAIN,
    startedByCall: callIdSchema.parse('call-agent'),
    rootId: MAIN,
    depth: 2,
    title: 'Reader',
    state: 'idle',
    lastOutcome: 'completed',
    startedAt: 2,
  };

  return {
    historyAccess: historyOf,
    reopened: reopenedHarnessOptions({
      sessions: [main, agent],
      openNodes: new Map([
        [MAIN, nodeIdSchema.parse('a1')],
        [AGENT, nodeIdSchema.parse('a2')],
      ]),
    }),
  };
}

/** Stored histories where every log holds `messages`. */
function storedHistories(messages: readonly HistoryMessage[]): HistoryAccess {
  return {
    logOf: () => ({
      append: () => Promise.resolve(),
      async *read() {
        for (const [seq, entry] of messages.entries()) yield { seq, entry };
      },
    }),
  };
}

describe('the agents extension on a reopened conversation', () => {
  /** Messages the main agent's `control` tool as the model would, naming the sub-agent's node. */
  async function messageRestored(params: {
    run: Awaited<ReturnType<typeof activate>>;
    text: string;
  }) {
    const { run, text } = params;
    const control = run.tools.find((tool) => tool.name === 'control')!;
    const node = run.harness.sessions.nodeIdOf(AGENT) ?? '';
    const result = await runTool({
      tools: [control],
      call: {
        id: callIdSchema.parse('m1'),
        name: 'control',
        input: { description: 'messages the sub-agent', id: node, action: 'message', text },
      },
      signal: new AbortController().signal,
      session: run.harness.mainSession,
    });

    return { node, result };
  }

  it('takes over the idle sub-agents it went on with, and runs one again on its stored history when messaged, under the same node', async () => {
    const world = reopenedWorld();
    const run = await activate({ ...world });
    const { node, result } = await messageRestored({ run, text: 'and the tests?' });

    await until(() => run.seen.length > 0);

    expect(result.isError).toBe(false);
    expect(node).toBe('a2');
    expect(
      run.seen[0]?.messages.map((message) => ('content' in message ? message.content : '')),
    ).toEqual(['task', 'findings', 'and the tests?']);
    expect(run.seen[0]?.session?.ref.id).toBe(AGENT);
    expect(run.harness.sessions.nodeIdOf(AGENT)).toBe('a2');
    // Taken over once: nothing is left for anyone else.
    expect(run.harness.sessions.takeRestoredAgents()).toEqual([]);
  });

  it('refuses the message, starting nothing, when a tool the history called is not available now', async () => {
    const called: HistoryMessage[] = [
      { role: 'user', content: 'task', at: 1 },
      {
        role: 'assistant',
        content: '',
        toolCalls: [{ id: callIdSchema.parse('c1'), name: 'gone_tool', input: {} }],
        at: 2,
      },
      { role: 'tool', toolCallId: callIdSchema.parse('c1'), content: 'ok', isError: false, at: 3 },
    ];
    const run = await activate({ ...reopenedWorld(storedHistories(called)) });
    const { result } = await messageRestored({ run, text: 'go on' });

    expect(result.isError).toBe(true);
    expect(JSON.stringify(result)).toContain('gone_tool');
    expect(run.seen).toEqual([]);
    expect(run.harness.tasks.list()).toEqual([]);
  });

  it('takes the restored sub-agents even without the history service, so no later extension can', async () => {
    const { reopened } = reopenedWorld();
    const run = await activate({ reopened });

    expect(run.harness.sessions.takeRestoredAgents()).toEqual([]);
  });
});

describe('the agents extension', () => {
  it('contributes await_tasks, the node tools, control and start_agent from the run services', async () => {
    const { names, result } = await activate({});

    expect(result.failed).toEqual([]);
    expect(names).toEqual(
      expect.arrayContaining(['await_tasks', 'nodes', 'inspect', 'control', 'start_agent']),
    );
    expect(names).not.toContain('task_status');
    // Stopping and messaging are `control`'s, not tools of their own.
    expect(names).not.toContain('cancel_task');
    expect(names).not.toContain('message_agent');
  });

  it('starts a sub-agent through the scopes its manifest grants, runs the loop on the child it owns and reports back', async () => {
    const seen: Parameters<RunLoop>[0][] = [];
    const runSession: RunLoop = async (options) => {
      seen.push(options);

      return {
        reason: 'completed',
        messages: [
          ...options.messages,
          { role: 'assistant', content: 'child report', toolCalls: [] },
        ],
      };
    };
    const { tools, harness, result } = await activate({ runSession });
    const start = tools.find((tool) => tool.name === 'start_agent')!;
    const outcome = await runTool({
      tools: [start],
      call: {
        id: callIdSchema.parse('c1'),
        name: 'start_agent',
        input: { description: 'd', title: 'Review', task: 'Review the patch.' },
      },
      signal: new AbortController().signal,
      session: harness.mainSession,
    });

    await harness.tasks.nextSettled();

    expect(result.failed).toEqual([]);
    expect(outcome.isError).toBe(false);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.session?.registry).toBe(harness.sessions);
    expect(harness.tasks.report(taskIdSchema.parse('t1'))).toBe('child report');
    expect(seen[0]?.tools.map((tool) => tool.name)).toEqual(
      expect.arrayContaining(['report_status', 'start_agent', 'control']),
    );
  });

  it('adds read_output and search_output only when the host supplies an output store', async () => {
    const without = await activate({});
    const withStore = await activate({ outputs: new MemoryOutputStore() });

    expect(without.names).not.toContain('read_output');
    expect(withStore.names).toEqual(expect.arrayContaining(['read_output', 'search_output']));
  });

  it('adds the history tools only when the host supplies the history service', async () => {
    const without = await activate({});
    const withHistory = await activate({ historyAccess: emptyHistories });

    expect(without.names).not.toContain('search_history');
    expect(withHistory.names).toEqual(
      expect.arrayContaining(['search_history', 'read_history_entry']),
    );
  });

  it('shares its output tools with sub-agents, ahead of what other extensions share', async () => {
    const sharer = sharingExtension((scope) => scope.share({ tools: [fakeTool('shared_tool')] }));
    const run = await activate({ outputs: new MemoryOutputStore(), extras: [sharer] });
    const { tools } = await startedWith(run);

    expect(tools.map((tool) => tool.name).slice(0, 3)).toEqual([
      'read_output',
      'search_output',
      'shared_tool',
    ]);
  });

  it('shares hooks and task tools from a dependent extension to its sub-agents', async () => {
    const sharer = sharingExtension((scope) =>
      scope.share({ taskTools: [fakeTool('start_job')], hooks: [fakeHook('shared-hook')] }),
    );
    const { tools, hooks } = await startedWith(await activate({ extras: [sharer] }));

    expect(hooks.map((hook) => hook.name)).toEqual(['shared-hook']);
    expect(tools.map((tool) => tool.name)).toContain('start_job');
  });

  it('provides a write-only sub-agents service: no lists to read or change, only share', async () => {
    const held: unknown[] = [];
    const snoop = fakeExtension({
      name: 'snoop',
      dependsOn: ['agents'],
      requires: [SUB_AGENTS.name],
      activate: ({ services }) => {
        held.push(services.get(SUB_AGENTS));

        return {};
      },
    });
    const sharer = sharingExtension((scope) =>
      scope.share({ tools: [fakeTool('kept')], hooks: [fakeHook('kept')] }),
    );
    const run = await activate({ extras: [sharer, snoop] });
    const service = held[0] as Record<string, unknown>;

    expect(Object.keys(service)).toEqual(['share']);
    expect(Object.isFrozen(service)).toBe(true);

    for (const name of ['tools', 'taskTools', 'hooks']) expect(name in service).toBe(false);

    expect(() => {
      service.tools = [];
    }).toThrow(TypeError);

    const { tools, hooks } = await startedWith(run);

    expect(tools.map((tool) => tool.name)).toContain('kept');
    expect(hooks.map((hook) => hook.name)).toEqual(['kept']);
  });

  it('copies what is shared: changing the lists given afterwards changes nothing', async () => {
    const given = [fakeTool('first')];
    const sharer = sharingExtension((scope) => {
      scope.share({ tools: given });
      given.length = 0;
    });
    const { tools } = await startedWith(await activate({ extras: [sharer] }));

    expect(tools.map((tool) => tool.name)).toContain('first');
  });

  describe('rejects what would break every sub-agent, sharing nothing from that call', () => {
    /** The service as a dependent extension holds it, after the run is active. */
    async function shareWith() {
      let held: Pick<SubAgentScope, 'share'> | undefined;
      const sharer = sharingExtension((scope) => {
        held = scope;
      });
      const run = await activate({ extras: [sharer] });

      return { run, share: held!.share };
    }

    it.each<[string, unknown]>([
      ['a null tool', { tools: [null] }],
      ['a null hook', { hooks: [null] }],
      ['a tool with no name', { tools: [{}] }],
      ['a tool with an empty name', { tools: [{ name: '' }] }],
      ['a hook whose name is not a string', { hooks: [{ name: 1 }] }],
    ])('%s', async (_what, given) => {
      const { share } = await shareWith();
      // Plain JavaScript is not held to the type.
      const misuse = share as (given: unknown) => void;

      expect(() => misuse(given)).toThrow(SubAgentShareError);
      expect(() => misuse(given)).toThrow(/non-empty string name/);
    });

    it('a duplicate name within the call, against what was shared before, and a hook against a hook', async () => {
      const { run, share } = await shareWith();

      expect(() => share({ tools: [fakeTool('twice'), fakeTool('twice')] })).toThrow(/twice/);
      // The rejected call kept nothing, so the name is still free.
      share({ tools: [fakeTool('once')], hooks: [fakeHook('h')] });
      expect(() => share({ taskTools: [fakeTool('once')] })).toThrow(SubAgentShareError);
      expect(() => share({ hooks: [fakeHook('h')] })).toThrow(/hook named h/);

      const { tools, hooks } = await startedWith(run);

      expect(tools.filter((tool) => tool.name === 'twice')).toEqual([]);
      expect(tools.filter((tool) => tool.name === 'once')).toHaveLength(1);
      expect(hooks.map((hook) => hook.name)).toEqual(['h']);
    });

    it.each(['report_status', 'start_agent', 'control', 'await_tasks'])(
      'the name %s, which every sub-agent already gets',
      async (name) => {
        const { share } = await shareWith();

        expect(() => share({ tools: [fakeTool(name)] })).toThrow(SubAgentShareError);
      },
    );

    it('a name that changes between reads: the one that passed the checks is the one shared', async () => {
      const { run, share } = await shareWith();
      let reads = 0;
      // The first read is an allowed name, any later one a reserved name: a check that reads the
      // name once and keeps the object would let `report_status` through.
      const shifty = {
        ...fakeTool('placeholder'),
        get name() {
          reads += 1;

          return reads === 1 ? 'allowed' : 'report_status';
        },
      };

      // Plain JavaScript is not held to the type, and a getter `name` is not one.
      (share as (given: unknown) => void)({ tools: [shifty] });

      const { tools } = await startedWith(run);

      expect(tools.map((tool) => tool.name)).toContain('allowed');
      expect(tools.filter((tool) => tool.name === 'report_status')).toHaveLength(1);
    });

    it('a name the agents extension shared itself', async () => {
      const { share } = await shareWith();

      expect(() => share({ tools: [fakeTool('read_output')] })).not.toThrow();
    });
  });

  it('is skipped, naming the services, when the host supplies no run services', async () => {
    const host = new ExtensionHost({ extensions: [createAgentsExtension()] });
    const { failed, skipped } = await host.activate({ signal: new AbortController().signal });

    expect(failed).toEqual([]);
    expect(skipped).toEqual([
      {
        extension: 'agents',
        reason: 'service',
        missing: [
          'session-info',
          'child-sessions',
          'background-tasks',
          'nodes',
          'node-control',
          'model',
          'instructions',
        ],
      },
    ]);
  });

  it('declares in its manifest exactly the tools it contributes under every option, in order', async () => {
    const { names } = await activate({
      historyAccess: emptyHistories,
      outputs: new MemoryOutputStore(),
    });

    expect(names).toEqual(readManifest(new URL('../../../sheavly.json', import.meta.url)).tools);
  });
});
