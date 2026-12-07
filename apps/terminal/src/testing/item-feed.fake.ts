import type { ItemId } from '@sheavly/protocol/item/item.types';
import { itemEventSchema, itemIdSchema } from '@sheavly/protocol/item/item.validator';
import type { ChatItem } from '../transcript/transcript.types.js';

/** Test-only: the item id numbered `n`, as the loop would have minted one. */
export const itemIdOf = (n: number): ItemId =>
  itemIdSchema.parse(`10000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`);

/** Test-only: what an item says, as the chat is handed it, parsed with the contract's schema. */
const itemEvent = (raw: object): ChatItem => ({
  type: 'item_event',
  event: itemEventSchema.parse(raw),
});

/** What a tool item says about its call: its number, its call id (none for a provider that sent none) and its turn. */
type ToolParams = {
  n: number;
  callId?: string;
  description?: string;
  turn?: number;
  /** The tool's name; `run_command` unless a test is about another tool. */
  name?: string;
};

/** What a tool item's end holds besides its call: a result, a launched task, or a result left out. */
type ToolEnd = {
  result?: { content: string; isError?: boolean; durationMs?: number; artifacts?: object[] };
  /** An item with neither a result, a task nor a result left out: not what the loop makes. */
  bare?: boolean;
  launched?: boolean;
  /** The launched task's id (default `t1`), for a test of what the chat draws of it. */
  taskId?: string;
  omittedResult?: number;
  reason?: 'completed' | 'interrupted' | 'failed';
};

const header = ({
  n,
  callId,
  description = `tool ${String(n)}`,
  turn = 0,
  name = 'run_command',
}: ToolParams) => ({
  ...(callId !== undefined && { callId }),
  name,
  description,
  turn,
});

/** What a completed tool item holds of its end: a launched task, a result left out, or a result. */
function endOf(params: ToolParams & ToolEnd): object {
  if (params.launched) {
    return {
      task: {
        info: {
          id: params.taskId ?? 't1',
          callId: params.callId ?? 'none',
          command: 'helper',
          description: params.description ?? '',
          kind: 'agent',
          status: 'running',
          startedAt: 1,
          output: '',
        },
        nodeId: 'worker',
        durationMs: 1,
      },
    };
  }

  if (params.bare) return {};

  if (params.omittedResult !== undefined) return { omitted: { result: params.omittedResult } };

  return { result: { isError: false, durationMs: 300, ...(params.result ?? { content: 'ok' }) } };
}

/**
 * Test-only: the items of an agent channel in the item form, each as the `item_event` the chat is
 * handed: what a stored `item` entry becomes (`…Done`), and what a live frame says (`…Started`,
 * `delta`). A tool's input is its call id as the command, as `step` has it, so the same step
 * draws the same in either form.
 */
export const itemFeed = {
  messageStarted: (n: number): ChatItem =>
    itemEvent({ type: 'item_started', itemId: itemIdOf(n), kind: 'message' }),
  delta: (params: { n: number; offset: number; text: string }): ChatItem =>
    itemEvent({
      type: 'item_delta',
      itemId: itemIdOf(params.n),
      offset: params.offset,
      text: params.text,
    }),
  messageDone: (params: { n: number; text: string }): ChatItem =>
    itemEvent({
      type: 'item_completed',
      item: { kind: 'message', id: itemIdOf(params.n), text: params.text, reason: 'completed' },
    }),
  reasoningDone: (n: number): ChatItem =>
    itemEvent({
      type: 'item_completed',
      item: { kind: 'reasoning', id: itemIdOf(n), omitted: 5000, reason: 'completed' },
    }),
  toolStarted: (params: ToolParams): ChatItem =>
    itemEvent({
      type: 'item_started',
      itemId: itemIdOf(params.n),
      kind: 'tool_call',
      ...header(params),
    }),
  /** A tool that completed: with `result` (the default is `ok`), a launched task, or a result left out. */
  toolDone: (params: ToolParams & ToolEnd): ChatItem =>
    itemEvent({
      type: 'item_completed',
      item: {
        kind: 'tool_call',
        id: itemIdOf(params.n),
        ...header(params),
        input: { command: params.callId ?? `tool ${String(params.n)}` },
        ...endOf(params),
        reason: params.reason ?? 'completed',
      },
    }),
};
