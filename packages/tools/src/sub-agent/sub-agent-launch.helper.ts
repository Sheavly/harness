import type { Tool } from '@sheavly/core/tool/tool.types';
import type { HistoryMessage } from '@sheavly/protocol/history/history.types';
import type { SessionRef } from '@sheavly/protocol/session/session.types';
import type { TaskInfo } from '@sheavly/protocol/task/task.types';
import { startWork } from '@sheavly/runtime/tasks/work.utils';
import { runSubAgent } from './sub-agent-run.helper.js';
import { subAgentWork } from './sub-agent-work.utils.js';
import type { SubAgentOptions, SubAgentRunStart } from './sub-agent.types.js';

/**
 * Starts the runs of one sub-agent, the first and each that continues it. Each is a task of its
 * own (so its report is delivered once and it can be grouped with `await_tasks`) on the same
 * session, and so the same node; the history of the runs so far is kept here and seeds the next,
 * so a continued sub-agent goes on from what it already read and did. `tools` is read when each
 * run starts.
 */
export function launcherFor(params: {
  wiring: SubAgentOptions['scopes'];
  options: SubAgentOptions;
  child: SessionRef;
  title: string;
  tools: () => Tool[];
  /** What the sub-agent already holds: a restored one starts from its stored history. */
  seed?: readonly HistoryMessage[];
}): (run: SubAgentRunStart) => TaskInfo {
  const { wiring, options, child, title, tools, seed = [] } = params;
  let history: HistoryMessage[] = [...seed];

  return (run) => {
    // Synchronous with the task starting: nothing can run between this check and the task.
    run.beforeLaunch?.();

    return startWork({
      tasks: wiring.tasks,
      work: subAgentWork({
        command: `sub-agent: ${title}`,
        description: run.description,
        callId: run.callId,
        sessionId: run.sessionId,
        // The task and the child session are one node, paired by this id and never by the call
        // id, which a provider may repeat.
        agentSessionId: child.id,
        run: ({ signal, onOutput }) =>
          runSubAgent({
            options,
            child,
            task: run.message,
            files: run.files ?? [],
            tools: tools(),
            signal,
            onOutput,
            history,
            onMessages: (kept) => {
              history = kept;
            },
          }),
      }),
    });
  };
}
