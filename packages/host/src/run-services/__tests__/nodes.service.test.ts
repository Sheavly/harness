import { describe, expect, it } from 'vitest';
import { ExtensionUndeclaredError } from '@sheavly/extension/errors/manifest.errors';
import { ScopeDeactivatedError } from '@sheavly/extension/errors/scopes.errors';
import { NODES } from '@sheavly/extension/run-services/run-services.utils';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import { startWork } from '@sheavly/runtime/tasks/work.utils';
import { scopeRun } from '../../testing/scope-run.fake.js';
import { waitingWork as waiting } from '../../testing/waiting-work.fake.js';

const reader = (name: string, grants: string[]) => ({ name, requires: [NODES.name], grants });

/** A main session with two sub-agents, a command on one of them, and an extension that reads nodes. */
async function runWithNodes(grants = ['node:read']) {
  const run = scopeRun();
  const main = run.harness.mainSession.id;
  const startChild = (title: string) =>
    run.harness.sessions.startChild({
      parentId: main,
      startedByCall: callIdSchema.parse(title),
      title,
    });
  const left = startChild('left');
  const right = startChild('right');

  await run.activate([reader('n', grants)]);
  startWork({ tasks: run.harness.tasks, work: waiting(left.id) });

  return { run, main, left, right, nodes: run.servicesOf('n').get(NODES) };
}

describe('the nodes service', () => {
  it('reads the nodes under the session it is asked about, at any depth', async () => {
    const { main, nodes } = await runWithNodes();

    // Siblings read most recently active first, which real time decides here: the order is the
    // runtime reader's own tests, and this one is about what the scope lets through.
    const titles = nodes.list({ sessionId: main }).map((each) => each.node.title);

    expect(titles.toSorted()).toEqual(['left', 'right', 'waits']);
    expect(nodes.subtree(main)[0]).toMatchObject({ depth: 0, node: { title: 'go' } });
  });

  it('shows a session its own branch only, and reads another’s node as one that never was', async () => {
    const { run, main, left, right, nodes } = await runWithNodes();
    const rightNode = run.harness.sessions.nodeIdOf(right.id) ?? nodeIdSchema.parse('x');
    const mainNode = run.harness.sessions.nodeIdOf(main) ?? nodeIdSchema.parse('x');

    expect(nodes.list({ sessionId: left.id }).map((each) => each.node.title)).toEqual(['waits']);
    expect(nodes.get({ sessionId: left.id, id: rightNode })).toBeUndefined();
    expect(nodes.get({ sessionId: left.id, id: mainNode })).toBeUndefined();
    expect(nodes.get({ sessionId: left.id, id: nodeIdSchema.parse('zz9') })).toBeUndefined();
  });

  it('gives a node with the task that runs it', async () => {
    const { run, main, nodes } = await runWithNodes();
    const [command] = nodes.list({ sessionId: main, filter: { kind: 'command' } });
    const detail = command && nodes.get({ sessionId: main, id: command.node.id });

    expect(detail?.task?.id).toBe(run.harness.tasks.list()[0]?.id);
  });

  it('refuses each verb without node:read, naming the extension and the grant', async () => {
    const { main, nodes } = await runWithNodes([]);
    const verbs = [
      () => nodes.list({ sessionId: main }),
      () => nodes.subtree(main),
      () => nodes.get({ sessionId: main, id: nodeIdSchema.parse('a1') }),
    ];

    for (const verb of verbs) {
      expect(verb).toThrow(ExtensionUndeclaredError);
      expect(verb).toThrow(/n.*node:read/s);
    }
  });

  it('holds nothing that writes, and nothing that reaches a registry', async () => {
    const { nodes } = await runWithNodes();

    for (const name of ['release', 'open', 'restore', 'setStatus', 'setTitle', 'channel', 'tree']) {
      expect(name in nodes).toBe(false);
    }

    expect(Object.isFrozen(nodes)).toBe(true);
  });

  it('throws deactivated after the host stops the extension', async () => {
    const run = scopeRun();
    const { deactivate } = await run.activate([reader('n', ['node:read'])]);
    const nodes = run.servicesOf('n').get(NODES);

    await deactivate();

    expect(() => nodes.subtree(run.harness.mainSession.id)).toThrow(ScopeDeactivatedError);
  });
});
