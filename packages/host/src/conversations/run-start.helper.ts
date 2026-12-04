import type { StoredAttachment } from '@sheavly/protocol/attachment/attachment.types';
import { describeAttachments } from '@sheavly/protocol/attachment/attachment.utils';
import { partsText } from '@sheavly/protocol/message/message.utils';
import type { SendPromptRequest } from '@sheavly/protocol/server/server.types';
import type { LiveConversation } from './conversations.types.js';

/** The text of a prompt as the user wrote it: its text, or the text of its parts. */
export function promptTextOf(prompt: SendPromptRequest): string {
  return 'text' in prompt ? prompt.text : partsText(prompt.parts);
}

/**
 * What a UI may show for a prompt that has files: its text, or when it has none the files' names,
 * types and sizes, so a prompt of only attachments is never blank.
 */
export function promptDisplayOf(params: {
  prompt: SendPromptRequest;
  attachments: readonly StoredAttachment[];
}): string {
  const typed = promptTextOf(params.prompt);

  return typed.trim() === '' ? describeAttachments(params.attachments) : typed;
}

/**
 * Says on the main agent's channel that the user's prompt `prompt` has started a run, so one
 * ordered channel reads the run from its start. Call it as the prompt starts: after the main
 * session has the prompt's message, and before any event of the run, which come only once they
 * are read. A conversation that keeps no channels, or a closed one, writes nothing.
 */
export function noteRunStartedByPrompt(params: {
  live: LiveConversation;
  prompt: SendPromptRequest;
  /** The references stored for the prompt's files; the entry never holds their bytes. */
  attachments: readonly StoredAttachment[];
}): void {
  const { harness } = params.live;
  const node = harness.sessions.nodeIdOf(harness.mainSession.id);
  const messageId = harness.sessions.messageOf(harness.mainSession.id);

  if (node === undefined || messageId === undefined) return;

  harness.nodeChannels?.noteRunStarted({
    node,
    cause: 'prompt',
    messageId,
    text: promptTextOf(params.prompt),
    ...(params.attachments.length > 0 && { attachments: params.attachments }),
  });
}
