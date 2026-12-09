import type { Tool } from '@sheavly/core/tool/tool.types';
import type { StoredAttachment } from '@sheavly/protocol/attachment/attachment.types';
import type { HistoryMessage } from '@sheavly/protocol/history/history.types';
import type { CallId } from '@sheavly/protocol/message/message.types';
import type { SessionId, SessionRef } from '@sheavly/protocol/session/session.types';
import type { TaskInfo } from '@sheavly/protocol/task/task.types';
import { startWork } from '@sheavly/runtime/tasks/work.utils';
import { runSubAgent } from './sub-agent-run.helper.js';
import { subAgentWork } from './sub-agent-work.utils.js';
import type { SubAgentOptions } from './sub-agent.types.js';

/** What one run of a sub-agent is started with: the prompt, and the task that carries it. */
type SubAgentRunStart = {
  message: string;
  /** The files handed over with the message (`attachmentsFor`); none for a run that continues it. */
  files?: readonly StoredAttachment[];
  callId: CallId;
  description: string;
  /** The session the run's task belongs to, and whose turn is told when it finishes. */
  sessionId: SessionId;
};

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
}): (run: SubAgentRunStart) => TaskInfo {
  const { wiring, options, child, title, tools } = params;
  let history: HistoryMessage[] = [];

  return (run) =>
    startWork({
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
}
