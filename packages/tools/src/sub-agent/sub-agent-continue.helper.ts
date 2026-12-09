import { ToolCallError } from '@sheavly/core/errors/tool.errors';
import { attributeValue } from '@sheavly/core/text/text.utils';
import type { CallId } from '@sheavly/protocol/message/message.types';
import type { SessionId } from '@sheavly/protocol/session/session.types';
import {
  cannotContinuePrompt,
  continuedAgentPrompt,
  reportPendingPrompt,
} from './message-agent.prompt.js';
import type { MessageAgentOptions } from './message-agent.types.js';

/**
 * Continues the idle sub-agent `id` with `message` as the prompt of its next run, when `sender`
 * is the session that started it, and answers what the model is told; answers nothing for any
 * other sender, who goes on to queue the message in its inbox. Throws a `ToolCallError` when the
 * sub-agent cannot be continued: nothing remembers how to run it, or its last report has not
 * reached `sender` yet (a second run's task would take a node the first still holds).
 */
export function continueIdleAgent(params: {
  options: Pick<MessageAgentOptions, 'resumes' | 'taskControl'>;
  id: SessionId;
  title: string;
  message: string;
  sender: SessionId;
  /** The session that started the sub-agent, as the registry records it. */
  starter: SessionId | undefined;
  call: { callId: CallId; description: string };
}): string | undefined {
  const { options, id, title, message, sender, starter, call } = params;

  // Only the starter continues it; anyone else above it queues a message, whatever is remembered.
  if (starter !== sender) return undefined;

  const resumable = options.resumes?.get(id);

  const { taskControl } = options;

  if (resumable?.parent !== sender || !taskControl) {
    throw new ToolCallError({ reason: 'unavailable', message: cannotContinuePrompt(id) });
  }

  if (taskControl.list(sender).some((task) => task.agentSessionId === id)) {
    throw new ToolCallError({ reason: 'unavailable', message: reportPendingPrompt(id) });
  }

  const started = resumable.start({ message, sessionId: sender, ...call });

  return continuedAgentPrompt({ title: attributeValue(title), sessionId: id, taskId: started.id });
}
