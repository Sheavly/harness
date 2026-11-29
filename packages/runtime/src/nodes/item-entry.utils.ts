import { StoreError } from '@sheavly/core/errors/store.errors';
import type { ChannelEntry } from '@sheavly/core/store/store.types';
import {
  ITEM_CHANNEL_FORMAT,
  MAX_CHANNEL_ENTRY_CHARS,
  MAX_OMITTED_CALL_CHARS,
} from '@sheavly/protocol/channel/channel.constants';
import { nodeItemSchema } from '@sheavly/protocol/channel/item-entry.validator';
import { MAX_ITEM_DESCRIPTION_CHARS } from '@sheavly/protocol/item/item.constants';
import type { Item } from '@sheavly/protocol/item/item.types';
import { cutAtCodePoint } from '@sheavly/protocol/item/item.utils';
import type { MessageId } from '@sheavly/protocol/message/message.types';
import { ITEM_REPLACED_EVENT_TYPES } from './nodes.constants.js';
import { taskInfoPreviews } from './task-preview.utils.js';

type ToolCallItem = Extract<Item, { kind: 'tool_call' }>;
type LaunchedTask = NonNullable<ToolCallItem['task']>;

/** Whether a loop event of `type` is one the items of an agent's channel in the item form replace. */
export const isReplacedByItem = (type: string): boolean =>
  (ITEM_REPLACED_EVENT_TYPES as readonly string[]).includes(type);

/**
 * Whether this release can read the channel whose `opened` entry is `opened`: it names no form
 * (the earlier one) or the item form. A channel of any other form was written by a newer release.
 */
export const isKnownChannelFormat = (opened: ChannelEntry): boolean =>
  opened.format === undefined || opened.format === ITEM_CHANNEL_FORMAT;

/**
 * How large `value` is as the store counts it: its JSON, in characters; infinite for a value JSON
 * cannot write (a BigInt in a tool's artifact) or hold (a string past the engine's limit), which
 * then fits no entry.
 */
function sizeOf(value: unknown): number {
  try {
    return JSON.stringify(value).length;
  } catch (caughtError) {
    // Only what JSON cannot hold (a BigInt is a TypeError, a string past the engine's limit a
    // RangeError) means "does not fit": anything else is a bug and is not hidden.
    if (caughtError instanceof TypeError || caughtError instanceof RangeError) {
      return Number.POSITIVE_INFINITY;
    }

    throw caughtError;
  }
}

/**
 * The size an item says a value it left out had: its JSON, or, for a value JSON cannot write, the
 * `fallback` that needs no JSON (at least 1, as the schema wants a positive whole number).
 */
function omittedSize(params: { value: unknown; fallback: number }): number {
  const size = sizeOf(params.value);

  return Number.isFinite(size) ? size : Math.max(1, params.fallback);
}

/** `task` without the id of the call that launched it when that is longer than its bound, never cut. */
function boundedTask(task: LaunchedTask): LaunchedTask {
  const { callId, ...info } = task.info;

  if (callId === undefined || callId.length > MAX_OMITTED_CALL_CHARS) return { ...task, info };

  return { ...task, info: { ...info, callId } };
}

/**
 * A tool item with the fields a provider or a tool controls cut to the bounds the schema holds:
 * the name and the description at a code point, and the call's id left out when it is empty or
 * longer than its bound, never cut (a cut id would match another call). The id of the call a
 * launched task holds is left out when longer than its bound too.
 */
function boundedTool(item: ToolCallItem): ToolCallItem {
  const { callId, task, ...rest } = item;

  return {
    ...rest,
    name: cutAtCodePoint({ text: item.name, max: MAX_OMITTED_CALL_CHARS }),
    description: cutAtCodePoint({ text: item.description, max: MAX_ITEM_DESCRIPTION_CHARS }),
    ...(callId !== undefined &&
      callId.length > 0 &&
      callId.length <= MAX_OMITTED_CALL_CHARS && { callId }),
    ...(task && { task: boundedTask(task) }),
  };
}

/**
 * `item` without its result, which it says it left out, and with its size. A result JSON cannot
 * hold (a BigInt in an artifact) is sized by its text, since a size must not need the JSON.
 */
function withoutResult(item: ToolCallItem): ToolCallItem {
  const { result, ...rest } = item;
  const size = omittedSize({ value: result, fallback: result?.content.length ?? 0 });

  return { ...rest, omitted: { ...item.omitted, result: size } };
}

/** `item` without its input, which it says it left out, and with its size (1 for one JSON cannot hold). */
function withoutInput(item: ToolCallItem): ToolCallItem {
  const { input, ...rest } = item;

  return {
    ...rest,
    omitted: { ...item.omitted, input: omittedSize({ value: input, fallback: 1 }) },
  };
}

/**
 * `tool` with a launched task's snapshot cut to each preview of it in turn (`taskInfoPreviews`),
 * every one lighter than the one before and built on `tool`, which is already the lightest form.
 */
function withTaskPreviews(tool: ToolCallItem): ToolCallItem[] {
  const { task } = tool;

  if (!task) return [];

  return taskInfoPreviews(task.info).map((info) => ({ ...tool, task: { ...task, info } }));
}

/**
 * The forms of `item` to try, whole first and then with less: a tool call without its result, then
 * without its input too; reasoning without its replay state. A call that launched a task has no
 * result to drop, so after those its task's output, command, error, description and reasons are
 * cut to previews, one after the other (`taskInfoPreviews`), the last of them always within an
 * entry. A message has one form, since it never reaches the limit (`MAX_ITEM_TEXT_CHARS`).
 */
function forms(item: Item): Item[] {
  if (item.kind === 'reasoning') {
    const { item: state, ...rest } = item;

    return state === undefined ? [item] : [item, { ...rest, omitted: sizeOf(state) }];
  }

  if (item.kind === 'message') return [item];

  const tool = boundedTool(item);
  const tried: Item[] = [tool];
  let lighter = tool;

  if (tool.result !== undefined) {
    lighter = withoutResult(tool);
    tried.push(lighter);
  }

  if (tool.input !== undefined) {
    lighter = withoutInput(lighter);
    tried.push(lighter);
  }

  return [...tried, ...withTaskPreviews(lighter)];
}

/**
 * The entry that stores a completed item on its agent's channel (`nodeItemSchema`), with the
 * originating `messageId` where there was one. A store keeps an entry of at most
 * `MAX_CHANNEL_ENTRY_CHARS` and refuses a longer one, which would end the channel, so an item that
 * does not fit keeps its header and drops what is large, each marked omitted with its size (a
 * tool's result, then its input; a reasoning item's state), and the header is cut to its bounds.
 * A launched task has nothing to drop, so its output, command, error, description and reasons are
 * cut to previews (`taskInfoPreviews`): the schema has no marker for that. A form whose size
 * cannot be measured (a BigInt in an artifact) does not fit, and a result or input JSON cannot
 * hold is dropped like a large one.
 *
 * Throws a `StoreError` for an item that cannot be stored: one that is not an item the channel's
 * schema holds, or, for any other than a task's whose ids are within their bounds, one that still
 * does not fit. The writer ends the channel then, as for an event JSON cannot write, and never
 * stores an entry the readers would refuse.
 */
export function itemEntry(params: {
  channel: string;
  cursor: string;
  at: number;
  item: Item;
  messageId?: MessageId | undefined;
}): ChannelEntry {
  const { channel, cursor, at, item, messageId } = params;
  const entries = forms(item).map((stored): ChannelEntry => ({
    channel,
    cursor,
    at,
    type: 'item',
    item: stored,
    ...(messageId !== undefined && { messageId }),
  }));
  const fitting = entries.find((entry) => sizeOf(entry) <= MAX_CHANNEL_ENTRY_CHARS);

  if (!fitting) {
    throw new StoreError({
      reason: 'invalid',
      message: `An item of channel ${channel} does not fit an entry, even without what is large`,
    });
  }

  if (!nodeItemSchema.safeParse(fitting).success) {
    throw new StoreError({
      reason: 'invalid',
      message: `An item of channel ${channel} is not one a channel stores`,
    });
  }

  return fitting;
}
