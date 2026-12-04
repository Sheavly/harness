import type { StoredAttachment } from '@sheavly/protocol/attachment/attachment.types';
import type { AgentEvent } from '@sheavly/protocol/event/event.types';
import type { MessageId } from '@sheavly/protocol/message/message.types';
import type { ConversationId, SendPromptRequest } from '@sheavly/protocol/server/server.types';
import type { LiveConversation, PreparedPrompt } from './conversations.types.js';
import { noteRunStartedByPrompt } from './run-start.helper.js';
import type { TitleSources } from './title-sources.service.js';

/**
 * Reads a run nobody else reads; a failed one is on the stream already, so `onFailure` hears it
 * instead of a rejection nothing awaits, which would stop the host.
 */
export async function readToEnd(params: {
  events: AsyncIterable<AgentEvent>;
  onFailure: (error: unknown) => void;
}): Promise<void> {
  try {
    for await (const _event of params.events);
  } catch (caughtError) {
    params.onFailure(caughtError);
  }
}

/**
 * Starts the run of a prompt on its conversation, announces it (the agent's channel, the title,
 * `onStarted`), and returns the run's events, which only come once they are read, so the
 * announcement is made before any of them. `onAbandoned` is called after a run stopped before
 * anyone read it has ended on its own (see `Conversation.send`).
 *
 * When the announcement throws the run is live and nobody will read it, so `stop` is aborted: the
 * run ends, and `onAbandoned` then takes back what only it held. The error is rethrown.
 */
export function startPromptRun(params: {
  id: ConversationId;
  live: LiveConversation;
  prompt: SendPromptRequest;
  prepared: Extract<PreparedPrompt, { text: string }>;
  attachments: StoredAttachment[];
  messageId: MessageId | undefined;
  stop: AbortController;
  stopSignal: AbortSignal;
  titles: TitleSources;
  onStarted: ((attachments: readonly StoredAttachment[]) => void) | undefined;
  onAbandoned: () => Promise<void>;
  /** Called once the conversation took the prompt, before the announcement; not when it refused. */
  onSent: () => void;
}): AsyncIterable<AgentEvent> {
  const { id, live, prompt, prepared, attachments, messageId, stop, stopSignal, titles } = params;
  const started = live.conversation.send(prepared.text, {
    signal: stopSignal,
    parts: prepared.parts,
    attachments,
    ...(messageId && { messageId }),
    onAbandoned: params.onAbandoned,
  });

  params.onSent();

  try {
    // Every user prompt that starts says so on its agent's channel, whoever sent it.
    noteRunStartedByPrompt({ live, prompt, attachments });
    titles.titleFromFirstPrompt({ id, live, prompt, attachments });
    params.onStarted?.(attachments);
  } catch (caughtError) {
    stop.abort();
    throw caughtError;
  }

  return started;
}
