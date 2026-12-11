import { afterEach, describe, expect, it } from 'vitest';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import type { SessionRef } from '@sheavly/protocol/session/session.types';
import { NodeReader } from '@sheavly/runtime/nodes/node-reader.service';
import { SessionRegistry } from '@sheavly/runtime/sessions/sessions.service';
import { TaskRegistry } from '@sheavly/runtime/tasks/tasks.service';
import { toolRunner } from '@sheavly/testing/tool/tool-runner.fake';
import { registryScopes } from '../../testing/registry-scopes.fake.js';
import { createControlTool } from '../control.tool.js';

let tasks: TaskRegistry;

afterEach(async () => {
  await tasks.cancelAll();
});

/** A main session, two sub-agents of it, and `control` over the registries as the host wires it. */
function world() {
  const sessions = new SessionRegistry();

  tasks = new TaskRegistry(sessions.nodeOwners);

  const scopes = registryScopes({
    sessions,
    tasks,
    runAgent: () => Promise.reject(new Error('no run is started here')),
  });
  const control = createControlTool({
    nodes: new NodeReader({ nodes: sessions.nodes, sessions, tasks }),
    sessions,
    children: scopes.children,
    nodeControl: scopes.nodeControl,
  });
  const main = sessions.startMain({ title: 'Main' });
  const child = (title: string) =>
    sessions.startChild({ parentId: main.id, startedByCall: callIdSchema.parse(title), title });

  return { sessions, main, middle: child('Middle'), other: child('Other'), control };
}

/** A command of `owner` that runs until it is stopped. */
function startCommand(owner: SessionRef) {
  return tasks.start({
    command: 'sleep',
    description: 'sleeps',
    sessionId: owner.id,
    backgroundKind: 'task',
    run: ({ signal }) =>
      new Promise((resolve) => signal.addEventListener('abort', () => resolve({ exitCode: 1 }))),
  });
}

const textOf = (result: { role: string; content?: unknown }) =>
  result.role === 'tool' && typeof result.content === 'string' ? result.content : '';

describe('control cancel acts only for the session that started the work', () => {
  it('refuses a caller above the starter, and the command keeps running', async () => {
    const w = world();
    const work = startCommand(w.middle);
    const node = tasks.nodeIdOf(work.id) ?? '';
    const refused = await toolRunner([w.control], w.main)('k1', 'control', {
      id: node,
      action: 'cancel',
    });

    expect(refused).toMatchObject({ isError: true });
    expect(textOf(refused)).toContain(`Only the agent that started node ${node}`);
    expect(tasks.get(work.id)?.status).toBe('running');
  });

  it('reads the node of a branch the caller is not above as not found, and the command keeps running', async () => {
    const w = world();
    const work = startCommand(w.middle);
    const node = tasks.nodeIdOf(work.id) ?? '';
    const refused = await toolRunner([w.control], w.other)('k1', 'control', {
      id: node,
      action: 'cancel',
    });

    expect(refused).toMatchObject({ isError: true });
    expect(textOf(refused)).toContain(`No node ${node} below you`);
    expect(tasks.get(work.id)?.status).toBe('running');
  });

  it('stops the command for the session that started it', async () => {
    const w = world();
    const work = startCommand(w.middle);
    const node = tasks.nodeIdOf(work.id) ?? '';
    const answer = await toolRunner([w.control], w.middle)('k1', 'control', {
      id: node,
      action: 'cancel',
    });

    expect(textOf(answer)).toContain(`Cancelled node ${node}`);
    expect(tasks.get(work.id)?.status).toBe('cancelled');
  });

  it('reads a node whose work was released as not found', async () => {
    const w = world();
    const work = startCommand(w.main);
    const node = tasks.nodeIdOf(work.id) ?? '';

    await tasks.cancel(work.id);
    tasks.release(work.id);

    const answer = await toolRunner([w.control], w.main)('k1', 'control', {
      id: node,
      action: 'cancel',
    });

    expect(answer).toMatchObject({ isError: true });
    expect(textOf(answer)).toContain(`No node ${node} below you`);
  });
});
