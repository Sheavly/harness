import { now } from '@sheavly/core/clock/clock.helper';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import { sessionIdSchema } from '@sheavly/protocol/session/session.validator';
import type { TaskId } from '@sheavly/protocol/task/task.types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionRegistry } from '../../sessions/sessions.service.js';
import { startControlledTask } from '../../testing/controlled-task.fake.js';
import { TaskRegistry } from '../../tasks/tasks.service.js';
import { NodeReader } from '../node-reader.service.js';
import type { ClosedNodeLookup } from '../node-reader.types.js';

const CALL = callIdSchema.parse('call_1');

/**
 * A main agent with two sub-agents, `left` and `right`, each running a command, and `left` with a
 * sub-agent of its own: so what main reads is all of it, and what `left` reads is its own branch.
 */
function world() {
  const sessions = new SessionRegistry();
  const tasks = new TaskRegistry(sessions.nodeOwners);
  const main = sessions.startMain({ title: 'main', id: sessionIdSchema.parse('main') });
  const left = sessions.startChild({ parentId: main.id, startedByCall: CALL, title: 'left' });
  const right = sessions.startChild({ parentId: main.id, startedByCall: CALL, title: 'right' });
  const deep = sessions.startChild({ parentId: left.id, startedByCall: CALL, title: 'deep' });
  const leftCommand = startControlledTask({ tasks, sessionId: left.id, callId: CALL });
  const rightCommand = startControlledTask({ tasks, sessionId: right.id, callId: CALL });
  const reader = new NodeReader({ nodes: sessions.nodes, sessions, tasks });
  const nodeOf = (session: { id: typeof main.id }) =>
    nodeIdSchema.parse(sessions.nodeIdOf(session.id));
  const nodeOfTask = (task: { id: TaskId }) => nodeIdSchema.parse(tasks.nodeIdOf(task.id));
  const titles = (found: { node: { title: string } }[]) => found.map((each) => each.node.title);

  return {
    sessions,
    tasks,
    reader,
    main,
    left,
    right,
    deep,
    leftCommand,
    rightCommand,
    nodeOf,
    nodeOfTask,
    titles,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('the nodes a session reads', () => {
  it('lists everything below it as a tree, depth counted from its own node, and not itself', () => {
    const { reader, main, titles } = world();
    const found = reader.list({ sessionId: main.id });

    expect(titles(found)).toEqual(['left', 'deep', 'work', 'right', 'work']);
    expect(found.map((each) => each.depth)).toEqual([1, 2, 2, 1, 2]);
  });

  it('puts the subtree under its own node first, at depth 0', () => {
    const { reader, main } = world();
    const [root, ...rest] = reader.subtree(main.id);

    expect(root).toMatchObject({ depth: 0, node: { title: 'main' } });
    expect(rest).toHaveLength(reader.list({ sessionId: main.id }).length);
  });

  it('shows a session only its own branch: nothing above it and nothing beside it', () => {
    const { reader, left, titles } = world();

    expect(titles(reader.list({ sessionId: left.id }))).toEqual(['deep', 'work']);
  });

  it('reads nothing for a session that has no node, and nothing for one with nothing below it', () => {
    const { reader, deep } = world();

    expect(reader.list({ sessionId: sessionIdSchema.parse('nobody') })).toEqual([]);
    expect(reader.subtree(sessionIdSchema.parse('nobody'))).toEqual([]);
    expect(reader.list({ sessionId: deep.id })).toEqual([]);
  });

  it('reads siblings that are still working before ones that ended', () => {
    const { reader, sessions, main, left, titles } = world();

    sessions.end({ id: left.id, state: 'completed' });

    expect(titles(reader.list({ sessionId: main.id, filter: { depth: 1 } }))).toEqual([
      'right',
      'left',
    ]);
  });

  it('reads the most recently active of working siblings first', () => {
    const { reader, sessions, main, right, titles } = world();

    vi.setSystemTime(now() + 1_000);
    sessions.report({ id: right.id, status: 'reading the tests' });

    expect(titles(reader.list({ sessionId: main.id, filter: { depth: 1 } }))).toEqual([
      'right',
      'left',
    ]);
  });
});

describe('a filter', () => {
  it('narrows by kind, by state and by depth', async () => {
    const { reader, main, leftCommand, titles } = world();

    expect(reader.list({ sessionId: main.id, filter: { kind: 'command' } })).toHaveLength(2);
    expect(titles(reader.list({ sessionId: main.id, filter: { kind: 'agent' } }))).toEqual([
      'left',
      'deep',
      'right',
    ]);
    expect(titles(reader.list({ sessionId: main.id, filter: { depth: 1 } }))).toEqual([
      'left',
      'right',
    ]);

    leftCommand.finish(0);
    await vi.advanceTimersByTimeAsync(0);

    expect(reader.list({ sessionId: main.id, filter: { state: 'completed' } })).toHaveLength(1);
  });

  it('narrows to what was active at or after a time', () => {
    const { reader, sessions, main, right, titles } = world();
    const since = now() + 1_000;

    vi.setSystemTime(since);
    sessions.report({ id: right.id, status: 'reading the tests' });

    expect(titles(reader.list({ sessionId: main.id, filter: { since } }))).toEqual(['right']);
  });
});

describe('inspecting one node', () => {
  it('gives the node with the task that runs it', () => {
    const { reader, main, left, leftCommand, nodeOfTask } = world();
    const command = nodeOfTask(leftCommand.task);
    const detail = reader.get({ sessionId: main.id, id: command });

    expect(detail).toMatchObject({ depth: 2, node: { kind: 'command' } });
    expect(detail?.task?.id).toBe(leftCommand.task.id);
    expect(reader.get({ sessionId: left.id, id: command })).toMatchObject({ depth: 1 });
  });

  it('gives a sub-agent its whole report once it has settled', async () => {
    const { reader, sessions, tasks, main, nodeOf } = world();
    const child = sessions.startChild({ parentId: main.id, startedByCall: CALL, title: 'writer' });

    tasks.start({
      command: 'sub-agent: writer',
      description: 'writer',
      callId: CALL,
      sessionId: main.id,
      agentSessionId: child.id,
      backgroundKind: 'agent',
      run: () => Promise.resolve({ exitCode: 0, report: 'All done.' }),
    });
    await tasks.nextSettled();

    expect(reader.get({ sessionId: main.id, id: nodeOf(child) })?.report).toBe('All done.');
  });

  it('reads a node outside the session’s subtree like one that never was', () => {
    const { reader, left, main, right, nodeOf, rightCommand, nodeOfTask } = world();
    const beside = nodeOfTask(rightCommand.task);
    const never = nodeIdSchema.parse('zz9');

    expect(reader.get({ sessionId: left.id, id: nodeOf(right) })).toBeUndefined();
    expect(reader.get({ sessionId: left.id, id: beside })).toBeUndefined();
    // Above the session, and its own node: the one above is unknown, its own is not.
    expect(reader.get({ sessionId: left.id, id: nodeOf(main) })).toBeUndefined();
    expect(reader.get({ sessionId: left.id, id: nodeOf(left) })).toMatchObject({ depth: 0 });
    expect(reader.get({ sessionId: main.id, id: never })).toBeUndefined();
  });

  it('reads a released node like one that never was', async () => {
    const { reader, main, rightCommand, tasks, nodeOfTask } = world();
    const node = nodeOfTask(rightCommand.task);

    rightCommand.finish(0);
    await tasks.nextSettled();
    tasks.takeUnreported();

    expect(tasks.release(rightCommand.task.id)).toBe(true);
    expect(reader.get({ sessionId: main.id, id: node })).toBeUndefined();
  });

  it('hands out copies: changing a node it gave changes nothing in the registry', () => {
    const { reader, sessions, main, left, nodeOf } = world();
    const found = reader.get({ sessionId: main.id, id: nodeOf(left) });

    if (found) found.node.title = 'changed';

    expect(sessions.nodes.get(nodeOf(left))?.title).toBe('left');
  });
});

describe('why a host closed a node', () => {
  const gone = nodeIdSchema.parse('zz9');

  function closedWorld() {
    const built = world();
    const { sessions, tasks, main, left, nodeOf } = built;
    const closed: ClosedNodeLookup = (id) =>
      id === gone || id === nodeOf(left)
        ? { reason: 'idle_time', ownerIds: [left.id, main.id] }
        : undefined;
    const reader = new NodeReader({ nodes: sessions.nodes, sessions, tasks, closed });

    return { ...built, reader };
  }

  it('tells the owner of the closed node the reason', () => {
    const { reader, left } = closedWorld();

    expect(reader.closedReason({ sessionId: left.id, id: gone })).toBe('idle_time');
  });

  it('tells an ancestor of the owner the reason too', () => {
    const { reader, main } = closedWorld();

    expect(reader.closedReason({ sessionId: main.id, id: gone })).toBe('idle_time');
  });

  it('tells another branch nothing', () => {
    const { reader, right } = closedWorld();

    expect(reader.closedReason({ sessionId: right.id, id: gone })).toBeUndefined();
  });

  it('tells nothing for a node still in the registry, even one the lookup knows', () => {
    const { reader, main, left, nodeOf } = closedWorld();

    expect(reader.closedReason({ sessionId: main.id, id: nodeOf(left) })).toBeUndefined();
  });

  it('tells nothing for an id the lookup does not know', () => {
    const { reader, main } = closedWorld();
    const unknown = nodeIdSchema.parse('zz8');

    expect(reader.closedReason({ sessionId: main.id, id: unknown })).toBeUndefined();
  });

  it('tells nothing without a lookup', () => {
    const { reader, main } = world();

    expect(reader.closedReason({ sessionId: main.id, id: gone })).toBeUndefined();
  });
});
