import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import type { NodeId } from '@sheavly/protocol/node/node.types';
import { NodeCommandError } from '../errors/node-commands.errors.js';
import { NodeCommands } from '../nodes/node-commands.service.js';
import type { NodeIds } from '../nodes/node-ids.service.js';
import type { StartTask } from '../tasks/tasks.types.js';
import { startControlledTask } from './controlled-task.fake.js';
import { conversation as baseConversation } from './stored-conversation.fake.js';

/** Test-only: the tool call every task of these worlds is started by. */
export const CALL = callIdSchema.parse('call_1');

/** Test-only: a run that goes on until it is aborted, as a stopped command or a sub-agent does. */
const UNTIL_ABORTED: StartTask['run'] = ({ signal }) =>
  new Promise((resolve) => {
    signal.addEventListener('abort', () => resolve({ exitCode: null }), { once: true });
  });

/**
 * Test-only: a conversation with a main agent and a sub-agent it started, and the commands to its
 * nodes. `cancelWaitMs` is how long a cancel waits for the process to exit; `ids` is the node
 * counter a reopened conversation would have, so the numbers below it are an earlier life's.
 */
export function commandsWorld(
  params: { cancelWaitMs?: number; mainId?: string; ids?: NodeIds } = {},
) {
  const { cancelWaitMs, mainId, ids } = params;
  const world = baseConversation({ ...(mainId && { mainId }), ...(ids && { ids }) });
  const { sessions, tasks, main } = world;
  const child = sessions.startChild({ parentId: main.id, startedByCall: CALL, title: 'sub' });

  return {
    sessions,
    tasks,
    main,
    child,
    mainNode: world.nodeOf(main.id),
    commands: new NodeCommands({ sessions, tasks, cancelWaitMs }),
  };
}

type CommandsWorld = ReturnType<typeof commandsWorld>;

/** Test-only: a running sub-agent: the work of its session, as `start_agent` starts it. */
export function startSubAgent(world: CommandsWorld) {
  const task = world.tasks.start({
    command: 'sub-agent: sub',
    description: 'sub',
    callId: CALL,
    sessionId: world.main.id,
    agentSessionId: world.child.id,
    backgroundKind: 'agent',
    run: UNTIL_ABORTED,
  });
  const node = world.sessions.nodeIdOf(world.child.id);

  if (!node) throw new Error('the sub-agent has no node');

  return { task, node };
}

/**
 * Test-only: a command or a service the main agent started, which runs until it is cancelled or
 * finishes. `title` is the command line the task shows.
 */
export function startWork(params: {
  world: CommandsWorld;
  kind: 'task' | 'service';
  title?: string;
}) {
  const { world, kind, title } = params;
  const started = startControlledTask({
    tasks: world.tasks,
    sessionId: world.main.id,
    callId: CALL,
    backgroundKind: kind,
    ...(title && { command: title, description: title }),
  });
  const node = world.tasks.nodeIdOf(started.task.id);

  if (!node) throw new Error('the work has no node');

  return { ...started, node };
}

/** Test-only: a command whose process ignores the abort, as one that left its group does. */
export function startStuckWork(world: CommandsWorld) {
  const task = world.tasks.start({
    command: 'stuck',
    description: 'stuck',
    callId: CALL,
    sessionId: world.main.id,
    run: () => new Promise(() => undefined),
  });
  const node = world.tasks.nodeIdOf(task.id);

  if (!node) throw new Error('the work has no node');

  return { task, node };
}

/** Test-only: the user's cancel of node `node`, as a command to it is given. */
export function cancelAsUser(params: { world: CommandsWorld; node: NodeId }) {
  const { world, node } = params;

  return world.commands.cancel({ nodeId: node, target: world.commands.target(node) });
}

/** Test-only: a node an extension added, which nothing can cancel or message. */
export function extensionNode(world: CommandsWorld) {
  return world.sessions.nodes.open({
    kind: 'notes.sync',
    title: 'Sync',
    parent: world.mainNode,
  }).id;
}

/** Test-only: what `run` throws, as the error, or undefined when it does not throw. */
export function refusalOf(run: () => unknown): NodeCommandError | undefined {
  try {
    run();
  } catch (caughtError) {
    if (caughtError instanceof NodeCommandError) return caughtError;

    throw caughtError;
  }

  return undefined;
}
