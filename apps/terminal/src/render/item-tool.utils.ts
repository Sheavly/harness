import type { EntryEvent } from '@sheavly/protocol/event/event.types';
import type { ToolCall } from '@sheavly/protocol/message/message.types';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import type { ToolItem } from './render.types.js';

/**
 * The call a tool item is, as a `tool_call_started` event would have named it: its id is the
 * provider's call id, or the item's own when it has none (it is not what tells running tools
 * apart: their item ids do, since a provider repeats call ids).
 */
export function callOf(item: ToolItem): ToolCall {
  // An input left out for its size is not there to show; nothing drawn reads it but the command.
  return {
    id: item.callId ?? callIdSchema.parse(item.id),
    name: item.name,
    input: item.input ?? {},
  };
}

/**
 * The `tool_result` event a completed tool item stands for, so a result is drawn one way whichever
 * form the channel is in. A call stopped before it settled has no result of its own in a malformed
 * item: it is drawn as a failed one, saying how the call ended. Not for an item that launched a
 * task, or whose result was left out: those have no result to draw.
 */
export function toolResultEventOf(item: ToolItem): Extract<EntryEvent, { type: 'tool_result' }> {
  const { result } = item;
  const call = callOf(item);

  return {
    seq: 0,
    type: 'tool_result',
    call,
    description: item.description,
    message: {
      role: 'tool',
      toolCallId: call.id,
      content: result?.content ?? `the call ended ${item.reason} before it returned a result`,
      isError: result?.isError ?? true,
    },
    durationMs: result?.durationMs ?? 0,
    ...(result?.artifacts !== undefined && { artifacts: result.artifacts }),
  };
}
