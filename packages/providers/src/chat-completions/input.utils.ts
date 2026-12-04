import type { Message } from '@sheavly/protocol/message/message.types';
import type { ProviderMessage } from '@sheavly/core/attachment/attachment.types';
import { chatToolMessage, chatUserMessage, toolFilesMessage } from './files.utils.js';
import type { ToolFiles } from './chat-completions.types.js';
import { parseOrThrow } from '@sheavly/core/validation/validation.validator';
import { ModelApiError } from '../errors/providers.errors.js';
import { ownReplay } from '../http/replay.utils.js';
import type { ReplayDropHandler } from '@sheavly/core/adapter/replay.types';
import { chatReasoningSchema } from './chat-completions.validator.js';

/**
 * Converts fresh message objects, excluding reasoning from other protocols/endpoints/models. A
 * tool message holds text only, so the files of a turn's tool results go in one user message right
 * after its last tool message (the tool messages must directly follow the assistant's calls).
 */
export function chatMessages(params: {
  messages: ProviderMessage[];
  source: string;
  replayReasoning: boolean;
  onReplayDropped?: ReplayDropHandler | undefined;
}): Record<string, unknown>[] {
  const { messages, source, replayReasoning, onReplayDropped } = params;
  const converted: Record<string, unknown>[] = [];
  const toolNames = new Map<string, string>();
  let turnFiles: ToolFiles[] = [];

  for (const message of messages) {
    if (message.role !== 'tool' && turnFiles.length > 0) {
      converted.push(toolFilesMessage(turnFiles));
      turnFiles = [];
    }

    if (message.role === 'user') {
      converted.push(chatUserMessage(message));
    } else if (message.role === 'tool') {
      const { message: toolMessage, files } = chatToolMessage({
        message,
        toolName: toolNames.get(message.toolCallId),
      });

      converted.push(toolMessage);

      if (files) turnFiles.push(files);
    } else {
      for (const call of message.toolCalls) toolNames.set(call.id, call.name);

      converted.push(assistantMessage({ message, source, replayReasoning, onReplayDropped }));
    }
  }

  if (turnFiles.length > 0) converted.push(toolFilesMessage(turnFiles));

  return converted;
}

function assistantMessage(params: {
  message: Extract<Message, { role: 'assistant' }>;
  source: string;
  replayReasoning: boolean;
  onReplayDropped: ReplayDropHandler | undefined;
}): Record<string, unknown> {
  const { message, source, replayReasoning, onReplayDropped } = params;

  return {
    role: 'assistant',
    content: message.content,
    ...(replayReasoning && {
      reasoning_content: ownThinking({ message, source, onReplayDropped }),
    }),
    ...(message.toolCalls.length > 0 && {
      tool_calls: message.toolCalls.map((call) => ({
        id: call.id,
        type: 'function',
        function: { name: call.name, arguments: JSON.stringify(call.input) },
      })),
    }),
  };
}

function ownThinking(params: {
  message: Extract<Message, { role: 'assistant' }>;
  source: string;
  onReplayDropped: ReplayDropHandler | undefined;
}): string {
  const { message, source, onReplayDropped } = params;

  return ownReplay({ items: message.reasoning, source, onDropped: onReplayDropped })
    .map(
      (item) =>
        parseOrThrow({
          schema: chatReasoningSchema,
          input: item.data,
          onInvalid: () =>
            new ModelApiError({
              reason: 'bad_payload',
              message: 'Invalid Chat Completions reasoning replay state',
            }),
        }).content,
    )
    .join('');
}
