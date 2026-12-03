import { describe, expect, it } from 'vitest';
import { itemsOf } from '../../../testing/channel-log.fake.js';
import { loopBody } from '../../../testing/loop-events.fake.js';
import { agentChannels } from '../../../testing/pre-channel-agents.fake.js';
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
const launchedBy = (task: ReturnType<typeof agentTask>) =>
  new OldStream()
    .appendUpdate({ type: 'session_started', session: mainInfo() })
    .appendEvent({ session: mainId(), body: loopBody.toolStarted('call_1') })
    .appendUpdate({ type: 'session_started', session: childInfo() })
    .appendEvent({ session: childId(), body: loopBody.text('child work') })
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
