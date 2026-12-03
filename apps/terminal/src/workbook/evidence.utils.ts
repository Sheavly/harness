import type { AttachedSource } from '@sheavly/client/attach/attach.types';
import type { Item } from '@sheavly/protocol/item/item.types';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import type { RunEvent } from './workbook.types.js';

type ToolCallItem = Extract<Item, { kind: 'tool_call' }>;

/**
 * The call a tool item made. A provider that sent no id (or one too long to keep) has none in the
 * item, so the item's own id stands in: a check pairs nothing by it, it only needs a call.
 */
function callOf(item: ToolCallItem) {
  return {
    id: callIdSchema.parse(item.callId ?? item.id),
    name: item.name,
    input: item.input ?? {},
  };
}

/**
 * The events a tool item stands for: the call's start, then its result, or the task it launched.
 * A result the item left out (too large to store) is an empty one marked `omitted`, so the call
 * still shows as made and settled and a check can tell that what it held is unknown.
 */
function toolEvents(params: { item: ToolCallItem; seq: number }): RunEvent[] {
  const { item, seq } = params;
  const call = callOf(item);
  const { description } = item;
  const message = (content: string, isError: boolean) => ({
    role: 'tool' as const,
    toolCallId: call.id,
    content,
    isError,
  });
  const started: RunEvent = { seq, type: 'tool_call_started', call, description };

  if (item.task) {
    return [
      started,
      {
        seq: seq + 1,
        type: 'task_running',
        call,
        description,
        task: item.task.info,
        nodeId: item.task.nodeId,
        message: message('', false),
        durationMs: item.task.durationMs,
      },
    ];
  }

  const { result } = item;

  return [
    started,
    {
      seq: seq + 1,
      type: 'tool_result',
      call,
      description,
      message: message(result?.content ?? '', result?.isError ?? false),
      durationMs: result?.durationMs ?? 0,
      ...(result?.artifacts !== undefined && { artifacts: result.artifacts }),
      ...(item.omitted?.result !== undefined && { omitted: true as const }),
    },
  ];
}

/**
 * The loop events one captured entry stands for, numbered from `seq`: what a check reads of a run
 * (`events.jsonl`), made from the entries of its channels, which an agent's channel keeps as items.
 * A tool item gives its `tool_call_started` and its `tool_result` or `task_running`; an event the
 * channel stores as it is (`done`, `run_failed`, `context_added`, `usage`, a task's end, a
 * summary...) and a notice of the tree (`storage_failed`, `extension_event`) are given as they
 * are. A message or a reasoning item gives none, since a check reads the conversation's messages
 * for what the model said. Gone with the items: the text deltas, the reasoning events, a turn's
 * `tool_batch`, the time between a call's start and its result (a call is told when it
 * completes) and the content of a result too large to keep: that `tool_result` is empty and marked
 * `omitted`. Every other entry (a node opening, a run's start, output) gives none.
 */
export function evidenceOfEntry(params: { entry: AttachedSource; seq: number }): RunEvent[] {
  const { entry, seq } = params;

  switch (entry.type) {
    case 'event':
      return [{ ...entry.event, seq }];
    case 'item':
      return entry.item.kind === 'tool_call' ? toolEvents({ item: entry.item, seq }) : [];
    case 'storage_failed':
      return [{ seq, type: 'storage_failed', error: entry.error }];
    case 'extension_event':
      return [
        {
          seq,
          type: 'extension_event',
          extension: entry.extension,
          kind: entry.kind,
          version: entry.version,
          data: entry.data,
          text: entry.text,
        },
      ];
    default:
      return [];
  }
}
