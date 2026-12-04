import type { ItemEvent } from '@sheavly/protocol/item/item.types';
import type { CallId } from '@sheavly/protocol/message/message.types';
import type { ChatItem } from '../transcript/transcript.types.js';

/**
 * The call a tool item names, from its header (it started) or its completed form: the provider's
 * id, which an item may not have. An item that is not a tool call names nothing.
 */
function callOfItemEvent(event: ItemEvent): CallId | undefined {
  if (event.type === 'item_delta') return undefined;

  if (event.type === 'item_started') return event.kind === 'tool_call' ? event.callId : undefined;

  return event.item.kind === 'tool_call' ? event.item.callId : undefined;
}

/**
 * The tool call an item of the main agent's channel names: the first thing it shows of the call
 * (it started, it is a task now, its result, or its item starting or completing), or that its
 * result was too large to store. None for any other item, and for a tool item with no call id: a
 * card held for a call it cannot be matched to waits for the run's end.
 */
export function callNamedBy(item: ChatItem): CallId | undefined {
  if (item.type === 'event_omitted') return item.call?.id;

  if (item.type === 'item_event') return callOfItemEvent(item.event);

  if (item.type !== 'event') return undefined;

  const { event } = item;

  return event.type === 'tool_call_started' ||
    event.type === 'task_running' ||
    event.type === 'tool_result'
    ? event.call.id
    : undefined;
}

/** Whether `item` is the main agent's run ending. */
export const endsRun = (item: ChatItem): boolean =>
  item.type === 'event' && item.event.type === 'done';
