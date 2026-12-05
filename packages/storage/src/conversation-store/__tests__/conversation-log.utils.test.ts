import { describe, expect, it } from 'vitest';
import { failureEntry } from '../conversation-log.utils.js';
import type { EntryEvent } from '@sheavly/protocol/event/event.types';
import { callIdSchema, messageIdSchema } from '@sheavly/protocol/message/message.validator';
import { modelIdSchema } from '@sheavly/protocol/model/model.validator';
import { sessionIdSchema } from '@sheavly/protocol/session/session.validator';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';

const sessionId = sessionIdSchema.parse('main');
const messageId = messageIdSchema.parse('00000000-0000-4000-8000-000000000001');
const conversationId = conversationIdSchema.parse('00000000-0000-4000-8000-000000000002');
const modelId = modelIdSchema.parse('4b1f9a52-3c5e-4a77-9d64-0e2b7f1c8a30');

function recorded(event: EntryEvent) {
  return failureEntry({
    record: { sessionId, messageId, at: 100, event },
    conversationId,
    modelId,
  });
}

const toolResult = (message: { isError: boolean; content: string }): EntryEvent => {
  const call = {
    id: callIdSchema.parse('read-1'),
    name: 'read_file',
    input: { body: 'private request' },
  };

  return {
    seq: 0,
    type: 'tool_result',
    call,
    description: 'Read',
    durationMs: 1,
    message: { role: 'tool', toolCallId: call.id, ...message },
  };
};

describe('failure entry projection', () => {
  it('records tool identity and failure text without copying arguments', () => {
    const record = recorded(toolResult({ isError: true, content: 'password=private-secret' }));

    expect(record).toMatchObject({
      event: 'tool.failed',
      toolCallId: 'read-1',
      toolName: 'read_file',
      messageId,
      modelId,
      conversationId,
      sessionId,
      time: 100,
    });
    expect(record?.error).toMatchObject({ message: 'password=[REDACTED]' });
    expect(JSON.stringify(record)).not.toContain('private');
    expect(record).not.toHaveProperty('seq');
  });

  it('records nothing for a tool result that is not an error', () => {
    expect(recorded(toolResult({ isError: false, content: 'fine' }))).toBeUndefined();
  });

  it('records hook identity', () => {
    const record = recorded({
      seq: 0,
      type: 'hook_failed',
      hook: 'audit',
      handler: 'onError',
      error: 'Hook failed',
    });

    expect(record).toMatchObject({
      event: 'hook.failed',
      hook: 'audit',
      handler: 'onError',
      error: { message: 'Hook failed' },
      time: 100,
      messageId,
      modelId,
    });
    expect(record).not.toHaveProperty('seq');
  });

  it('keeps a failed run’s captured details beside its text', () => {
    const record = recorded({
      seq: 0,
      type: 'run_failed',
      error: 'Model failed',
      details: { name: 'ModelApiError', stack: 'at x', causes: [{ name: 'E', message: 'down' }] },
      session: { id: sessionId, rootId: sessionId, depth: 1 },
    });

    expect(record).toMatchObject({
      event: 'run.failed',
      time: 100,
      messageId,
      modelId,
      details: { name: 'ModelApiError', causes: [{ message: 'down' }] },
    });
    expect(record).not.toHaveProperty('seq');
  });

  it('projects an ordinary event to nothing', () => {
    expect(recorded({ seq: 0, type: 'text_delta', text: 'private prompt' })).toBeUndefined();
  });

  it('projects a storage failure to nothing', () => {
    expect(recorded({ seq: 0, type: 'storage_failed', error: 'disk full' })).toBeUndefined();
  });
});
