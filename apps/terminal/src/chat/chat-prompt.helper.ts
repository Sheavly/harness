import { findSkillMentions } from '@sheavly/coding/skills/skills.utils';
import { runEffortCommand, runModelWithWarning } from './chat-model.helper.js';
import { unknownCommand } from './chat.utils.js';
import type { ChatConversation, ChatInput, CommandContext } from './chat.types.js';

/** What `/model`, `/effort` and a message to send say, as the session prints it; none when they say nothing. */
export function runConversationCommand(params: {
  context: CommandContext;
  parsed: Extract<ChatInput, { kind: 'model' | 'effort' | 'prompt' }>;
}): Promise<string | undefined> {
  const { context, parsed } = params;

  switch (parsed.kind) {
    case 'model':
      return runModelWithWarning({ context, typed: parsed.name });
    case 'effort':
      return runEffortCommand({ conversation: context.conversation, typed: parsed.name });
    case 'prompt':
      return sendPrompt({ context, text: parsed.text });
  }
}

/**
 * Sends a message, which runs any skills it mentions (`/<name>` anywhere in it); one it starts
 * with that no skill has is an unknown command, reported instead of sent. What it does is heard
 * on the feed, and the line is owed until it does; what is returned is printed.
 */
async function sendPrompt(params: {
  context: CommandContext;
  text: string;
}): Promise<string | undefined> {
  const { conversation, attachments, owed } = params.context;
  const { text } = params;
  const unknown = await unknownPromptCommand({ text, conversation });

  if (unknown) return `Unknown command /${unknown}; /help lists them.`;

  // Whether the backend starts the line or queues it, it takes these staged files with it; a
  // file staged while the send is in flight is for the next line, so only these are cleared.
  const sent = attachments.takeSent();
  const { messageId } = await conversation.submit(text, sent.inputs);

  attachments.clearSent({ sent, messageId });
  owed.owe(messageId);

  return undefined;
}

/** Finds an unknown leading slash command; skill mentions elsewhere remain prompt text. */
export async function unknownPromptCommand(params: {
  text: string;
  conversation: Pick<ChatConversation, 'skills'>;
}): Promise<string | undefined> {
  const mentioned = findSkillMentions(params.text).map(({ name }) => name);

  // A prompt that mentions no skill has nothing to check, so it costs no request.
  if (mentioned.length === 0) return undefined;

  const known = new Set((await params.conversation.skills()).map(({ name }) => name));

  return unknownCommand({
    text: params.text,
    unknown: mentioned.filter((name) => !known.has(name)),
  });
}
