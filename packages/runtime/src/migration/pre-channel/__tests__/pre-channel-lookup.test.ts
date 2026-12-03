import { describe, expect, it } from 'vitest';
import { itemsOf } from '../../../testing/channel-log.fake.js';
import { loopBody } from '../../../testing/loop-events.fake.js';
import { agentChannels } from '../../../testing/pre-channel-agents.fake.js';
import { builtChannels } from '../../../testing/pre-channel-set.fake.js';
import {
  childId,
  childInfo,
  mainId,
  mainInfo,
  OldStream,
  taskInfo,
  taskRunningBody,
} from '../../../testing/pre-channel-stream.fake.js';
import { sourcesOf } from '../../../testing/pre-channel-story.fake.js';

/**
 * A sub-agent's task as the releases before the channel layout stored it: its snapshot has a kind
 * (`agent`) but names no session, so the task is joined to the agent by the call that started
 * both: the call id of the task is the one the session was started by (`startedByCall`).
 */
const agentTask = (callId: string) =>
  taskInfo({
    id: 'task_0',
    kind: 'agent',
    callId,
    command: 'child',
    description: 'child',
    startedAt: 1_035,
  });

/** A main agent whose call `call_1` started the child, and whose task event is for `task`. */
const childStarted = () =>
  new OldStream()
    .appendUpdate({ type: 'session_started', session: mainInfo() })
    .appendEvent({ session: mainId(), body: loopBody.toolStarted('call_1') })
    .appendUpdate({ type: 'session_started', session: childInfo() })
    .appendEvent({ session: childId(), body: loopBody.text('child work') });

const launchedBy = (task: ReturnType<typeof agentTask>) =>
  childStarted()
    .appendTask({ type: 'task_started', session: mainId(), task })
    .appendEvent({
      session: mainId(),
      body: taskRunningBody({ call: 'call_1', task }),
    });

const launchItem = async (task: ReturnType<typeof agentTask>) => {
  const stream = launchedBy(task);
  const { read, notes } = await agentChannels(sourcesOf({ entries: stream.entries, history: [] }));
  const [item] = itemsOf((read.get('a1') ?? []).filter((entry) => entry.type === 'item')).filter(
    (each) => each.kind === 'tool_call',
  );

  return { item, notes };
};

/**
 * The oldest form: a sub-agent's task has no kind either, so it reads as a command, and only the
 * call it carries (the one that started the child session) says it is the child's.
 */
const kindlessTask = (callId: string) =>
  taskInfo({ id: 'task_0', kind: 'task', callId, command: 'child', startedAt: 1_035 });

const channelNames = async (task: ReturnType<typeof kindlessTask>) => {
  const { read } = await builtChannels(
    sourcesOf({ entries: launchedBy(task).entries, history: [] }),
  );

  return [...read.keys()];
};

describe('the node a sub-agent’s task is in the oldest form, where it has no kind', () => {
  it('is the child the launching call started, and makes no command node of its own', async () => {
    const { item, notes } = await launchItem(kindlessTask('call_1'));

    expect(item?.kind === 'tool_call' && item.task?.nodeId).toBe('a2');
    expect(notes.problems).not.toContain('task_node_unmapped');
    expect(await channelNames(kindlessTask('call_1'))).toEqual(['tree', 'a1', 'a2']);
  });

  it('stays a command when no child was started by its call', async () => {
    const { item } = await launchItem(kindlessTask('call_7'));

    expect(item?.kind === 'tool_call' && item.task?.nodeId).toBe('c3');
    expect(await channelNames(kindlessTask('call_7'))).toEqual(['tree', 'a1', 'a2', 'c3']);
  });
});

const ownTask = kindlessTask('call_1');
const otherTask = taskInfo({ id: 'task_5', kind: 'task', callId: 'call_1', startedAt: 1_036 });

/** One call that started a child, with the task starts `tasks` of that call, in order. */
const sharedCallNames = async (tasks: (typeof ownTask)[]) => {
  const stream = childStarted();

  for (const task of tasks) stream.appendTask({ type: 'task_started', session: mainId(), task });

  const { read, set } = await builtChannels(sourcesOf({ entries: stream.entries, history: [] }));

  return { names: [...read.keys()], problems: set.report().problems };
};

describe('a call that two things share, in the oldest form', () => {
  it('keeps the command a call started along with the child, and counts nothing wrong', async () => {
    const { names, problems } = await sharedCallNames([ownTask, otherTask]);

    expect(names).toEqual(['tree', 'a1', 'a2', 'c3', 'c4']);
    expect(problems.map(({ kind }) => kind)).not.toContain('task_node_unmapped');
  });

  it('keeps both when the command came first', async () => {
    const { names } = await sharedCallNames([otherTask, ownTask]);

    expect(names).toEqual(['tree', 'a1', 'a2', 'c3', 'c4']);
  });

  it('keeps one task start of the call as a command when two children share it', async () => {
    const stream = childStarted()
      .appendUpdate({ type: 'session_started', session: childInfo({ id: 'session-child-two' }) })
      .appendTask({ type: 'task_started', session: mainId(), task: ownTask });
    const { read } = await builtChannels(sourcesOf({ entries: stream.entries, history: [] }));

    expect([...read.keys()]).toEqual(['tree', 'a1', 'a2', 'a3', 'c4']);
  });
});

describe('the node a sub-agent’s task is, when the task names no session', () => {
  it('is the agent node the launching call started, so the call keeps its link to the child', async () => {
    const { item, notes } = await launchItem(agentTask('call_1'));

    expect(item?.kind === 'tool_call' && item.task?.nodeId).toBe('a2');
    expect(notes.problems).not.toContain('task_node_unmapped');
  });

  it('is none when no child was started by that call, which is counted', async () => {
    const { item, notes } = await launchItem(agentTask('call_7'));

    expect(item?.kind === 'tool_call' && item.task?.nodeId).toBeUndefined();
    expect(notes.problems).toEqual(['task_node_unmapped']);
  });
});
