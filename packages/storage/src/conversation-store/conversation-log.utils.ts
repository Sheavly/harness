import type { LogEntry } from '@sheavly/logger/logger/logger.types';
import { createLogEntry } from '@sheavly/logger/logger/logger.utils';
import type { EntryEvent } from '@sheavly/protocol/event/event.types';
import type { MessageId } from '@sheavly/protocol/message/message.types';
import type { ModelId } from '@sheavly/protocol/model/model.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { SessionId } from '@sheavly/protocol/session/session.types';
import { LOG_EVENT } from './conversation-store.constants.js';

/**
 * The log entry for a failure an event of a run records, or `undefined` for any other event:
 * failure metadata only, never a prompt, a tool input, a successful output or reasoning. It is made
 * the way every entry is (`createLogEntry`), with the time the registry stamped the event with.
 * `modelId` is the model the session ran on when the event was published.
 */
export function failureEntry(params: {
  record: {
    sessionId: SessionId;
    messageId: MessageId | undefined;
    at: number;
    event: EntryEvent;
  };
  conversationId: ConversationId | undefined;
  modelId: ModelId | undefined;
}): LogEntry | undefined {
  const { record, conversationId, modelId } = params;
  const { event } = record;
  const fields = {
    sessionId: record.sessionId,
    messageId: record.messageId,
    conversationId,
    modelId,
  };
  const make = (name: (typeof LOG_EVENT)[keyof typeof LOG_EVENT], more: object) =>
    createLogEntry({
      service: 'storage',
      level: 'error',
      event: name,
      time: record.at,
      fields: { ...fields, ...more },
    });

  if (event.type === 'run_failed') {
    return make(LOG_EVENT.RUN_FAILED, { error: event.error, details: event.details });
  }

  if (event.type === 'hook_failed') {
    return make(LOG_EVENT.HOOK_FAILED, {
      error: event.error,
      hook: event.hook,
      handler: event.handler,
    });
  }

  if (event.type === 'tool_result' && event.message.role === 'tool' && event.message.isError) {
    return make(LOG_EVENT.TOOL_FAILED, {
      error: event.message.content,
      toolCallId: event.call.id,
      toolName: event.call.name,
    });
  }

  return undefined;
}
