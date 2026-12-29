import { nodeInfoSchema } from '@sheavly/protocol/node/node.validator';
import type { TreeView } from '@sheavly/protocol/tree/tree.types';

/** A node as the tree channel carries it, parsed with the wire schema. */
export function treeNode(raw: object): TreeView['nodes'][number] {
  return nodeInfoSchema.parse(raw);
}

const START = 1_700_000_000_000;

/**
 * A tree as a snapshot holds it: the main agent running, a sub-agent it started that is idle, a
 * command that finished, and a service the sub-agent started.
 */
export const storedTree = (): Pick<TreeView, 'nodes'> => ({
  nodes: [
    treeNode({
      id: 'main',
      kind: 'agent',
      title: 'Main agent',
      state: 'running',
      startedAt: START,
    }),
    treeNode({
      id: 'worker',
      parent: 'main',
      kind: 'agent',
      title: 'Check the lockfile',
      state: 'idle',
      status: 'waiting for a prompt',
      startedAt: START + 1,
      lastOutcome: 'completed',
    }),
    treeNode({
      id: 'build',
      parent: 'main',
      kind: 'command',
      title: 'npm run build',
      state: 'completed',
      startedAt: START + 2,
      endedAt: START + 3,
      command: 'npm run build',
      description: 'Build',
      output: 'ok',
      exitCode: 0,
    }),
    treeNode({
      id: 'dev',
      parent: 'worker',
      kind: 'service',
      title: 'dev server',
      state: 'running',
      startedAt: START + 4,
      command: 'npm run dev',
      description: 'Dev server',
      output: '',
    }),
  ],
});
