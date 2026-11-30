import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ExtensionUndeclaredError } from '@sheavly/extension/errors/manifest.errors';
import type { Contributions } from '@sheavly/extension/extension/extension.types';
import { BACKGROUND_TASKS } from '@sheavly/extension/run-services/run-services.utils';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import { MAX_TREE_NODES } from '@sheavly/protocol/node/node.constants';
import type { TaskId } from '@sheavly/protocol/task/task.types';
import { NodeError } from '@sheavly/runtime/errors/nodes.errors';
import type { ExtensionNodeKind } from '@sheavly/runtime/nodes/nodes.types';
import type { WorkDefinition } from '@sheavly/runtime/tasks/work.types';
import { NodeKindNotContributedError } from '../../errors/scopes.errors.js';
import { scopeRun } from '../../testing/scope-run.fake.js';
import { waitingWork } from '../../testing/waiting-work.fake.js';

const shape = z.object({});
const SYNC = 'notes.sync';
const DAEMON = 'notes.daemon';
const GRANTS = ['task:start', 'task:read', 'task:cancel'];

/** `notes` contributes a finite kind, a service kind, a work kind with no node kind and the reverse. */
const NOTES: Pick<Contributions, 'nodeKinds' | 'workKinds'> = {
  nodeKinds: [
    { kind: SYNC, version: 1, schema: shape },
    { kind: DAEMON, version: 1, schema: shape },
    { kind: 'notes.nowork', version: 1, schema: shape },
  ],
  workKinds: [
    { name: SYNC, description: 'Syncs', completion: 'finite' },
    { name: DAEMON, description: 'Runs on', completion: 'service' },
    { name: 'notes.declared', description: 'No node kind', completion: 'finite' },
  ],
};

/** Another extension with a kind of its own, which `notes` must not be able to start. */
const OTHER: Pick<Contributions, 'nodeKinds' | 'workKinds'> = {
  nodeKinds: [{ kind: 'other.thing', version: 1, schema: shape }],
  workKinds: [{ name: 'other.thing', description: 'Theirs', completion: 'finite' }],
};

type World = Awaited<ReturnType<typeof activated>>;

/** A run with `notes` and `other` active, each holding `held` and its own kinds. */
async function activated(held: string[] = GRANTS) {
  const run = scopeRun();
  const base = { requires: [BACKGROUND_TASKS.name], grants: held };

  await run.activate([
    { name: 'notes', ...base, kinds: NOTES },
    { name: 'other', ...base, kinds: OTHER },
  ]);

  return {
    run,
    main: run.harness.mainSession.id,
    scope: (name: string) => run.servicesOf(name).get(BACKGROUND_TASKS),
  };
}

/** The work of the main session that waits to be cancelled, as a node of `kind`. */
function nodeWork(params: { world: World; kind: ExtensionNodeKind }) {
  return { ...waitingWork(params.world.main), nodeKind: params.kind };
}

/** The node `task` is, as the run's node registry has it now. */
function nodeOf(params: { world: World; task: { id: TaskId } }) {
  const { tasks, nodes } = params.world.run.harness;
  const id = tasks.nodeIdOf(params.task.id);

  return id === undefined ? undefined : nodes.get(id);
}

/**
 * `work` naming `name` as its kind: what plain JavaScript can pass, which the type of `nodeKind`
 * keeps a typed caller from writing (a built-in name, a malformed one).
 */
function naming(work: WorkDefinition, name: string) {
  return Object.assign(work, { nodeKind: name });
}

describe('starting a node of a kind the extension contributed', () => {
  it('opens a node of that kind with the common fields the host owns, under the session', async () => {
    const world = await activated();
    const { run, main } = world;
    const task = world.scope('notes').start(nodeWork({ world, kind: SYNC }));
    const node = nodeOf({ world, task });

    expect(node).toMatchObject({
      kind: SYNC,
      title: 'waits',
      state: 'running',
      parent: run.harness.sessions.nodeIdOf(main),
    });
    expect(node?.startedAt).toBeTypeOf('number');
    expect(task).toMatchObject({ kind: 'task', status: 'running' });
    expect(run.harness.tasks.hasPendingTasks()).toBe(true);
    await run.harness.tasks.cancelAll();
  });

  it('ends the node in the state its work ended in, through the one lifecycle', async () => {
    const world = await activated();
    const { run, main } = world;
    const work = { ...waitingWork(main), run: async () => ({ exitCode: 0 }) };
    const task = world.scope('notes').start({ ...work, nodeKind: SYNC });

    await run.harness.tasks.nextSettled();

    const node = nodeOf({ world, task });

    expect(node).toMatchObject({ kind: SYNC, state: 'completed' });
    expect(node?.endedAt).toBeTypeOf('number');
  });

  it('is a service when its work kind says service: never awaited, whatever the caller passes', async () => {
    const world = await activated();
    const task = world.scope('notes').start({
      ...nodeWork({ world, kind: DAEMON }),
      backgroundKind: 'agent',
    });

    expect(task.kind).toBe('service');
    expect(nodeOf({ world, task })?.kind).toBe(DAEMON);
    expect(world.run.harness.tasks.hasPendingTasks()).toBe(false);
    await world.run.harness.tasks.cancelAll();
  });

  it('is cancelled by its owner with task:cancel, and its node ends cancelled', async () => {
    const world = await activated();
    const tasks = world.scope('notes');
    const task = tasks.start(nodeWork({ world, kind: SYNC }));

    await expect(tasks.cancel(task.id)).resolves.toMatchObject({ status: 'cancelled' });
    expect(nodeOf({ world, task })).toMatchObject({ kind: SYNC, state: 'cancelled' });
  });

  it('takes no session’s node and keeps no output: output:read has nothing to read', async () => {
    const world = await activated();
    const { run } = world;
    const before = run.harness.nodes.list().length;
    const task = world.scope('notes').start({
      ...nodeWork({ world, kind: SYNC }),
      agentSessionId: world.main,
    });
    const nodeId = run.harness.tasks.nodeIdOf(task.id);

    expect(run.harness.nodes.list()).toHaveLength(before + 1);
    expect(task).not.toHaveProperty('agentSessionId');
    expect(task).not.toHaveProperty('outputLog');
    expect(nodeId && run.harness.tasks.followOutput({ nodeId, listener: () => undefined })).toBe(
      undefined,
    );
    await run.harness.tasks.cancelAll();
  });
});

describe('what an extension cannot do with a node kind', () => {
  it('cannot read, cancel or group another extension’s node: it reads as unknown', async () => {
    const world = await activated();
    const { run, main } = world;
    const theirs = world.scope('other').start(nodeWork({ world, kind: 'other.thing' }));
    const notes = world.scope('notes');

    expect(notes.get(theirs.id)).toBeUndefined();
    expect(notes.report(theirs.id)).toBeUndefined();
    expect(notes.list()).toEqual([]);
    await expect(notes.cancel(theirs.id)).resolves.toBeUndefined();
    expect(() => notes.group({ ids: [theirs.id], reason: 'r', sessionId: main })).toThrow();
    expect(run.harness.tasks.get(theirs.id)?.status).toBe('running');
    await run.harness.tasks.cancelAll();
  });

  it.each([
    ['another extension’s kind', 'other.thing'],
    ['a built-in kind', 'agent'],
    ['a built-in kind', 'command'],
    ['a built-in kind', 'service'],
    ['a work kind it contributed with no node kind', 'notes.declared'],
    ['a node kind it contributed with no work kind', 'notes.nowork'],
    ['a name it never contributed', 'notes.unknown'],
    ['a name in a namespace that is not its own', 'notes2.sync'],
    ['a malformed name', 'Notes.Sync'],
    ['an empty name', ''],
  ])('refuses %s (%s) before anything starts', async (_why, name) => {
    const world = await activated();
    const { run } = world;
    const before = run.harness.nodes.list().length;
    const start = () => world.scope('notes').start(naming(waitingWork(world.main), name));

    expect(start).toThrow(NodeKindNotContributedError);
    expect(run.harness.nodes.list()).toHaveLength(before);
    expect(run.harness.tasks.list()).toEqual([]);
  });

  it.each([
    ['a very long string', 'x.'.repeat(5000)],
    ['a bigint', 10n],
    ['a symbol', Symbol('kind')],
    ['null', null],
    ['an object whose toJSON throws', { toJSON: () => Promise.reject(new Error('boom')) }],
    ['a cyclic object', cyclic()],
  ])('refuses %s with the typed error and a short message', async (_why, hostile) => {
    const world = await activated();
    const work = Object.assign({ ...waitingWork(world.main) }, { nodeKind: hostile });
    let refused: unknown;

    try {
      world.scope('notes').start(work);
    } catch (caughtError) {
      refused = caughtError;
    }

    expect(refused).toBeInstanceOf(NodeKindNotContributedError);
    expect(refused instanceof Error && refused.message.length).toBeLessThan(260);
  });

  it('refuses a start during activate, before the host recorded what it contributes', async () => {
    const run = scopeRun();
    const seen: unknown[] = [];

    await run.activate([
      {
        name: 'notes',
        requires: [BACKGROUND_TASKS.name],
        grants: GRANTS,
        kinds: NOTES,
        during: async (services) => {
          try {
            services
              .get(BACKGROUND_TASKS)
              .start({ ...waitingWork(run.harness.mainSession.id), nodeKind: SYNC });
          } catch (caughtError) {
            seen.push(caughtError);
          }
        },
      },
    ]);

    expect(seen).toHaveLength(1);
    expect(seen[0]).toBeInstanceOf(NodeKindNotContributedError);
  });

  it('refuses a start without task:start, as it does for any work', async () => {
    const world = await activated(['task:read', 'task:cancel']);
    const start = () => world.scope('notes').start(nodeWork({ world, kind: SYNC }));

    expect(start).toThrow(ExtensionUndeclaredError);
    expect(start).toThrow(/task:start/);
  });

  it('refuses a start past the node limit with the typed NodeError, leaving no task behind', async () => {
    const world = await activated();
    const { run } = world;

    while (run.harness.nodes.list().length < MAX_TREE_NODES) {
      run.harness.nodes.open({ kind: 'command', title: 'filler' });
    }

    const start = () => world.scope('notes').start(nodeWork({ world, kind: SYNC }));

    expect(start).toThrow(NodeError);
    expect(start).toThrow(expect.objectContaining({ reason: 'too_many_nodes' }));
    expect(world.scope('notes').list()).toEqual([]);
  });
});

/** An object that refers to itself, which `JSON.stringify` cannot print. */
function cyclic(): Record<string, unknown> {
  const loop: Record<string, unknown> = {};

  loop.self = loop;

  return loop;
}

/**
 * `work` with `key` a getter that answers `first` once and `later` after, and a count of its reads:
 * what an extension can write and a plain data property cannot.
 */
function flipping(params: { work: WorkDefinition; key: string; first: unknown; later: unknown }) {
  const { work, key, first, later } = params;
  let reads = 0;

  Object.defineProperty(work, key, {
    enumerable: true,
    configurable: true,
    get: () => (reads++ === 0 ? first : later),
  });

  return { work, reads: () => reads };
}

describe('work whose fields answer differently each time they are read', () => {
  it('starts as the built-in kind it first said it was, never as a kind it did not contribute', async () => {
    const world = await activated();
    const { run } = world;
    const agents = () => run.harness.nodes.list().filter((node) => node.kind === 'agent').length;
    const before = agents();
    const flip = flipping({
      work: waitingWork(world.main),
      key: 'nodeKind',
      first: undefined,
      later: 'agent',
    });
    const task = world.scope('notes').start(flip.work);

    expect(nodeOf({ world, task })?.kind).toBe('command');
    expect(agents()).toBe(before);
    expect(flip.reads()).toBeLessThanOrEqual(1);
    await run.harness.tasks.cancelAll();
  });

  it('starts as the kind it contributed when a later read names another extension’s kind', async () => {
    const world = await activated();
    const flip = flipping({
      work: waitingWork(world.main),
      key: 'nodeKind',
      first: SYNC,
      later: 'other.thing',
    });
    const task = world.scope('notes').start(flip.work);

    expect(nodeOf({ world, task })?.kind).toBe(SYNC);
    expect(flip.reads()).toBeLessThanOrEqual(1);
    await world.run.harness.tasks.cancelAll();
  });

  it('starts under the session it first named when a later read names another open one', async () => {
    const world = await activated();
    const { run, main } = world;
    const child = run.harness.sessions.startChild({
      parentId: main,
      startedByCall: callIdSchema.parse('call_1'),
      title: 'sub',
    });
    const flip = flipping({
      work: waitingWork(main),
      key: 'sessionId',
      first: main,
      later: child.id,
    });
    const task = world.scope('notes').start(flip.work);

    expect(flip.reads()).toBeLessThanOrEqual(1);
    expect(run.harness.tasks.getOwned({ id: task.id, sessionId: main })).toBeDefined();
    expect(run.harness.tasks.getOwned({ id: task.id, sessionId: child.id })).toBeUndefined();
    await run.harness.tasks.cancelAll();
  });

  it.each([
    ['a built-in kind', undefined],
    ['a contributed kind', SYNC],
  ])('reads each field of %s work at most once', async (_why, nodeKind) => {
    const world = await activated();
    const counts = new Map<string | symbol, number>();
    const work = new Proxy(
      { ...waitingWork(world.main), nodeKind, agentSessionId: world.main },
      {
        get(target, key, receiver) {
          counts.set(key, (counts.get(key) ?? 0) + 1);

          const value: unknown = Reflect.get(target, key, receiver);

          return value;
        },
      },
    );

    world.scope('notes').start(work);

    for (const key of ['nodeKind', 'backgroundKind', 'agentSessionId', 'capture', 'sessionId']) {
      expect(counts.get(key) ?? 0).toBeLessThanOrEqual(1);
    }

    await world.run.harness.tasks.cancelAll();
  });
});
