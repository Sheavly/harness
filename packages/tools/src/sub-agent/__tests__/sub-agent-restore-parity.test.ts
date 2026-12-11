import type { SubAgentOptions } from '../sub-agent.types.js';
import { createSubAgentTool } from '../sub-agent.tool.js';
import { toolsFor } from '../sub-agent-toolset.tool.js';
import { createAgentResumes } from '../sub-agent-resumes.helper.js';
import { rememberRestored } from '../sub-agent-restore-run.helper.js';
import type { RunWithRegistries } from '../../testing/registry-scopes.types.js';
import { registryScopes } from '../../testing/registry-scopes.fake.js';
import { createControlTool } from '../../control/control.tool.js';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { toolRunner } from '@sheavly/testing/tool/tool-runner.fake';
import { until } from '@sheavly/testing/wait/until.fake';
import { routedProvider, say } from '@sheavly/testing/provider/routed-provider.fake';
import { TaskRegistry } from '@sheavly/runtime/tasks/tasks.service';
import { SessionRegistry } from '@sheavly/runtime/sessions/sessions.service';
import { NodeReader } from '@sheavly/runtime/nodes/node-reader.service';
import type { SessionRef } from '@sheavly/protocol/session/session.types';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import { defineTool } from '@sheavly/core/tool/tool.utils';

const provider = routedProvider({ go: [say('done')] });

let tasks: TaskRegistry;

afterEach(async () => {
  await tasks.cancelAll();
});

const readFile = defineTool({
  name: 'read_file',
  description: 'reads',
  inputSchema: z.object({}),
  execute: async () => 'ok',
});

/** A conversation with a chain of running sub-agents down to the one that will start or wake `depth`. */
function chainTo(depth: number) {
  const sessions = new SessionRegistry();

  tasks = new TaskRegistry(sessions.nodeOwners);

  let parent: SessionRef = sessions.startMain({ title: 'Main' });

  for (let level = 2; level < depth; level += 1) {
    parent = sessions.startChild({
      parentId: parent.id,
      startedByCall: callIdSchema.parse(`mid${String(level)}`),
      title: `Level ${String(level)}`,
    });
  }

  const runs: string[][] = [];
  const runAgent: RunWithRegistries = async ({ messages, tools, session }) => {
    runs.push(tools.map(({ name }) => name));

    if (session.registry.get(session.ref.id)?.state === 'idle') {
      session.registry.resume(session.ref.id);
    }

    session.registry.idle({ id: session.ref.id, outcome: 'completed' });

    return { reason: 'completed', messages };
  };
  const scopes = registryScopes({ sessions, tasks, runAgent });
  const resumes = createAgentResumes();
  const options: SubAgentOptions = { scopes, provider, resumes, tools: [readFile] };

  return { sessions, parent, runs, scopes, options, resumes };
}

/** The tool names the sub-agent at `depth` gets when `start_agent` starts it. */
async function startedToolNames(depth: number): Promise<string[]> {
  const world = chainTo(depth);
  const start = createSubAgentTool(world.options);

  await toolRunner([start], world.parent)('s1', 'start_agent', { title: 'Reader', task: 'go' });
  await until(() => world.runs.length > 0);

  return world.runs[0] ?? [];
}

/** The tool names the restored sub-agent at `depth` gets when its starter messages it. */
async function restoredToolNames(depth: number): Promise<string[]> {
  const world = chainTo(depth);
  const child = world.sessions.startChild({
    parentId: world.parent.id,
    startedByCall: callIdSchema.parse('start'),
    title: 'Reader',
  });

  world.sessions.idle({ id: child.id, outcome: 'completed' });
  rememberRestored({
    options: world.options,
    restored: [child],
    readHistory: async () => [],
    toolsOf: ({ own, nested, child: restored }) =>
      toolsFor({ own, nested, child: restored, startAgent: createSubAgentTool }),
  });

  const control = createControlTool({
    nodes: new NodeReader({ nodes: world.sessions.nodes, sessions: world.sessions, tasks }),
    sessions: world.sessions,
    children: world.scopes.children,
    nodeControl: world.scopes.nodeControl,
    resumes: world.resumes,
  });

  await toolRunner([control], world.parent)('m1', 'control', {
    id: world.sessions.nodeIdOf(child.id) ?? '',
    action: 'message',
    text: 'go on',
  });
  await until(() => world.runs.length > 0);

  return world.runs[0] ?? [];
}

describe('a restored sub-agent compared with one start_agent starts at the same depth', () => {
  it.each([2, 3])('gets exactly the same tools at depth %i', async (depth) => {
    const started = await startedToolNames(depth);
    const restored = await restoredToolNames(depth);

    expect(restored).toEqual(started);
    expect(restored).toContain('read_file');
    expect(restored).toContain('report_status');
  });

  it('can nest, with control and start_agent, at depth 2', async () => {
    const names = await restoredToolNames(2);

    expect(names).toContain('start_agent');
    expect(names).toContain('control');
  });

  it('gets no start_agent at depth 3, the deepest level', async () => {
    expect(await restoredToolNames(3)).not.toContain('start_agent');
  });
});
