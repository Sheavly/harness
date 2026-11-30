import { z } from 'zod';
import type { Contributions } from '@sheavly/extension/extension/extension.types';
import { BACKGROUND_TASKS } from '@sheavly/extension/run-services/run-services.utils';
import type { BackgroundTaskScope } from '@sheavly/runtime/tasks/task-scope.types';
import { scopeRun } from './scope-run.fake.js';
import { waitingWork } from './waiting-work.fake.js';

const SYNC = 'notes.sync';
const GRANTS = ['task:start', 'task:read', 'task:cancel'];
const KINDS: Pick<Contributions, 'nodeKinds' | 'workKinds'> = {
  nodeKinds: [
    { kind: SYNC, version: 5, schema: z.looseObject({ done: z.number() }), cursor: 'byte' },
  ],
  workKinds: [{ name: SYNC, description: 'Syncs', completion: 'finite' }],
};
const OTHER: typeof KINDS = {
  nodeKinds: [{ kind: 'other.thing', version: 1, schema: z.object({}) }],
  workKinds: [{ name: 'other.thing', description: 'Theirs', completion: 'finite' }],
};

/** A finite node kind `<extension>.sync` and its work kind. */
export const KINDS_OF = (extension: string): typeof KINDS => ({
  nodeKinds: [{ kind: `${extension}.sync`, version: 1, schema: z.object({}) }],
  workKinds: [{ name: `${extension}.sync`, description: 'Syncs', completion: 'finite' }],
});

/** `notes` and `other` active, each with `grants`; `notes` has started a node of its kind. */
export async function activated(grants: string[] = GRANTS) {
  const run = scopeRun();
  const base = { requires: [BACKGROUND_TASKS.name], grants };
  const { deactivate } = await run.activate([
    { name: 'notes', ...base, kinds: KINDS },
    { name: 'other', ...base, kinds: OTHER },
  ]);
  const main = run.harness.mainSession.id;
  const scope = (name: string) => run.servicesOf(name).get(BACKGROUND_TASKS);
  const task = scope('notes').start({ ...waitingWork(main), nodeKind: SYNC });
  const theirs = scope('other').start({ ...waitingWork(main), nodeKind: 'other.thing' });
  const node = scope('notes').nodeOf(task.id);
  const registryNode = (id: typeof node) =>
    id === undefined ? undefined : run.harness.nodes.get(id);

  if (node === undefined) throw new Error('the task has no node');

  return { run, scope, task, theirs, node, deactivate, main, registryNode };
}

/** Calls `setNode` as plain JavaScript can: with parameters the types would keep a typed caller from writing. */
export function setNodeUntyped(scope: BackgroundTaskScope, params: object): void {
  const method: unknown = Reflect.get(scope, 'setNode');

  if (typeof method !== 'function') throw new Error('the scope has no setNode');

  Reflect.apply(method, scope, [params]);
}

/** What `run` throws, or undefined. */
export function thrownBy(run: () => unknown): unknown {
  try {
    run();
  } catch (caughtError) {
    return caughtError;
  }

  return undefined;
}
