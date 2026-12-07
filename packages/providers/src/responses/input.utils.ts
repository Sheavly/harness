import type { ProviderMessage } from '@sheavly/core/attachment/attachment.types';
import { ownReplay } from '../http/replay.utils.js';
import type { ReplayDropHandler } from '@sheavly/core/adapter/replay.types';
import { inputContent } from './content.utils.js';
import { MAX_CACHE_BREAKPOINTS } from './responses.constants.js';

// Translation from our Message shape to Responses API input items.

/**
 * Keep the boundary before the latest tool-call turn available for lookup, even when that turn
 * adds enough parallel results to fill every write slot. Remaining slots mark the latest results.
 */
export function breakpointIndexes(messages: ProviderMessage[]): Set<number> {
  const eligible = messages.flatMap((message, index) =>
    message.role === 'assistant' ? [] : [index],
  );
  const latestToolTurn = messages.findLastIndex(
    (message) => message.role === 'assistant' && message.toolCalls.length > 0,
  );
  const previousBoundary = eligible.findLast((index) => index < latestToolTurn);
  const marked = eligible.slice(-MAX_CACHE_BREAKPOINTS);

  if (previousBoundary !== undefined && !marked.includes(previousBoundary)) {
    marked[0] = previousBoundary;
  }

  return new Set(marked);
}

/** The `type` field of a user or assistant message item: sent only when `typedMessages` asks for it. */
export function messageType(typed: boolean | undefined): { type?: 'message' } {
  return typed ? { type: 'message' } : {};
}

/**
 * `reasoningSource`: resend reasoning items produced by this backend + model; others are dropped
 * (another provider's encrypted reasoning would be rejected). Undefined = send none.
 *
 * `cache`: undefined sends plain strings. Otherwise user and tool content is sent as blocks (so a
 * message's form doesn't change when it stops being the boundary) and `marked` adds a breakpoint.
 *
 * `typedMessages`: send user and assistant messages with `type: 'message'`, for a server that
 * refuses an assistant message without it (see `ResponsesProviderConfig`).
 *
 * Order within an assistant turn: reasoning → text → function calls, matching how the
 * Responses API emits them (the model reasons, then acts).
 */
export function toInputItems(params: {
  message: ProviderMessage;
  reasoningSource: string | undefined;
  onReplayDropped?: ReplayDropHandler | undefined;
  cache?: { marked: boolean };
  typedMessages?: boolean | undefined;
}): unknown[] {
  const { message, reasoningSource, cache, typedMessages } = params;
  const type = messageType(typedMessages);

  switch (message.role) {
    case 'user':
      return [{ ...type, role: 'user', content: inputContent({ message, cache }) }];
    case 'assistant':
      return [
        ...ownReplay({
          items: message.reasoning,
          source: reasoningSource,
          onDropped: params.onReplayDropped,
        }).map((item) => item.data),
        ...(message.content ? [{ ...type, role: 'assistant', content: message.content }] : []),
        ...message.toolCalls.map((call) => ({
          type: 'function_call',
          call_id: call.id,
          name: call.name,
          arguments: JSON.stringify(call.input),
        })),
      ];
    case 'tool':
      return [
        {
          type: 'function_call_output',
          call_id: message.toolCallId,
          output: inputContent({ message, cache }),
        },
      ];
  }
}
