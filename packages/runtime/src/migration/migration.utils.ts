import type { ChannelEntry } from '@sheavly/core/store/store.types';
import { MAX_OMITTED_CALL_CHARS } from '@sheavly/protocol/channel/channel.constants';
import { cursorKind } from '@sheavly/protocol/channel/channel.utils';
import { cursorSchema } from '@sheavly/protocol/channel/cursor.validator';
import type { EntryEvent } from '@sheavly/protocol/event/event.types';
import { MAX_ITEM_DESCRIPTION_CHARS } from '@sheavly/protocol/item/item.constants';
import type { Item, ItemId } from '@sheavly/protocol/item/item.types';
import { cutAtCodePoint } from '@sheavly/protocol/item/item.utils';
import type { CallId, MessageId, ToolMessage } from '@sheavly/protocol/message/message.types';
import { messageIdSchema } from '@sheavly/protocol/message/message.validator';
import { itemEntry } from '../nodes/item-entry.utils.js';
import type {
  Draft,
  Flushed,
  PendingStart,
  SpawnedAtRewrite,
  UnmappedReason,
} from './migration.types.js';
import { spawnedAtSchema } from './migration.validator.js';

type ToolCallItem = Extract<Item, { kind: 'tool_call' }>;
type ResultEvent = Extract<EntryEvent, { type: 'tool_result' | 'task_running' }>;

/** The call's id as the item's header says it: left out when empty (the item's own bounds cut the rest). */
const callIdPart = (callId: CallId) => (callId === '' ? {} : { callId });

/**
 * The tool item of a settled call, from the `tool_result` or `task_running` event that carries the
 * call, its description and what became of it, as the loop makes it. `turn` is the ordinal of the
 * model call that made the call. A task with no node id (a log older than the field) has the
 * result its message holds, as the loop makes it. `message` is the event's, a tool message.
 */
export function settledToolItem(params: {
  id: ItemId;
  event: ResultEvent;
  message: ToolMessage;
  turn: number;
}): ToolCallItem {
  const { id, event, message, turn } = params;
  const { call, description } = event;
  const base = {
    kind: 'tool_call' as const,
    id,
    name: call.name,
    description,
    turn,
    ...callIdPart(call.id),
    input: call.input,
    reason: 'completed' as const,
  };

  if (event.type === 'task_running' && event.nodeId !== undefined) {
    return {
      ...base,
      task: { info: event.task, nodeId: event.nodeId, durationMs: event.durationMs },
    };
  }

  const artifacts = event.type === 'tool_result' ? event.artifacts : undefined;

  return {
    ...base,
    result: {
      content: message.content,
      isError: message.isError,
      ...(artifacts && { artifacts }),
      durationMs: event.durationMs,
    },
  };
}

/**
 * What waits for a result: a call's header, cut to the bounds an item holds so a pending call
 * is small. The id is kept whole, as a result is matched to it by that id.
 */
export function pendingStart(params: {
  callId: CallId;
  name: string;
  description: string;
  turn: number;
}): PendingStart {
  const { callId, name, description, turn } = params;

  return {
    callId,
    name: cutAtCodePoint({ text: name, max: MAX_OMITTED_CALL_CHARS }),
    description: cutAtCodePoint({ text: description, max: MAX_ITEM_DESCRIPTION_CHARS }),
    turn,
  };
}

/** The item of a call that started and never settled: its header and the reason `interrupted`. */
function interruptedToolItem(params: { id: ItemId; start: PendingStart }): ToolCallItem {
  const { id, start } = params;

  return {
    kind: 'tool_call',
    id,
    name: start.name,
    description: start.description,
    turn: start.turn,
    ...callIdPart(start.callId),
    reason: 'interrupted',
  };
}

/**
 * The item of a call whose result an `event_omitted` stub stands for: the header the stub holds
 * (no description) or the waiting start's, the size of what it left out as the result's, and the turn the call started
 * in, or the last turn that ended when no start waits for it.
 */
export function omittedToolItem(params: {
  id: ItemId;
  call: { id: CallId; name: string };
  description: string;
  size: number;
  turn: number;
}): ToolCallItem {
  const { id, call, description, size, turn } = params;

  return {
    kind: 'tool_call',
    id,
    name: call.name,
    description,
    turn,
    callId: call.id,
    omitted: { result: size },
    reason: 'completed',
  };
}

/**
 * The item of a call that left the wait: omitted, with the size of the stub that stood for its
 * result, or interrupted when no stub did.
 */
export function flushedToolItem(params: { id: ItemId; flushed: Flushed }): ToolCallItem {
  const { id, flushed } = params;
  const { start, size } = flushed;

  if (size === undefined) return interruptedToolItem({ id, start });

  const call = { id: start.callId, name: start.name };

  return omittedToolItem({ id, call, description: start.description, size, turn: start.turn });
}

/**
 * The header of the item a result stub becomes: the call the stub names, or, for a stub with no
 * call, the start it settled (with its description). Undefined when the stub has neither.
 */
export function omittedHeader(params: {
  call: { id: CallId; name: string } | undefined;
  start: PendingStart | undefined;
}) {
  const { call, start } = params;

  if (call) return { call, description: '' };

  if (!start) return undefined;

  return { call: { id: start.callId, name: start.name }, description: start.description };
}

/** The user message an entry answers, or undefined when it has none or what it holds is not an id. */
export function messageIdOf(entry: ChannelEntry): MessageId | undefined {
  const parsed = messageIdSchema.safeParse(entry.messageId);

  return parsed.success ? parsed.data : undefined;
}

/**
 * The entry that stores `item` on `channel`, for the cursor it is given: `itemEntry`, which cuts
 * what does not fit and throws a `StoreError` when nothing makes it fit.
 */
export function itemDraft(params: {
  channel: string;
  item: Item;
  at: number;
  messageId?: MessageId | undefined;
}): Draft {
  const { channel, item, at, messageId } = params;

  return (cursor) => itemEntry({ channel, cursor, at, item, messageId });
}

/** A completed message item of `text`, made well formed as the loop makes it. */
export function messageItem(params: { id: ItemId; text: string }): Item {
  return { kind: 'message', id: params.id, text: params.text.toWellFormed(), reason: 'completed' };
}

/**
 * Why a cursor a child names cannot be in the map without reading the channel, or undefined for a
 * cursor of a numbered channel, which may be (whether it is in the channel is known at the end).
 */
export function unmappableReason(cursor: string): UnmappedReason | undefined {
  if (!cursorSchema.safeParse(cursor).success) return 'malformed';

  return cursorKind(cursor) === 'byte' ? 'other_kind' : undefined;
}

/**
 * A child's `opened` entry with its `spawnedAt` moved through `map` (old cursor to new, from the
 * transform of the parent's channel). An entry with no `spawnedAt` is `absent`; one whose cursor
 * the map does not hold is `unmapped` and left as it is, for the caller to count: a cursor past the
 * parent's end, of another kind or malformed, since a stored log is not trusted. Never throws.
 */
export function rewriteSpawnedAt(params: {
  opened: ChannelEntry;
  map: ReadonlyMap<string, string>;
}): SpawnedAtRewrite {
  const { opened, map } = params;
  const parsed = spawnedAtSchema.safeParse(opened.spawnedAt);

  if (opened.spawnedAt === undefined) return { outcome: 'absent', entry: opened };

  const moved = parsed.success ? map.get(parsed.data.cursor) : undefined;

  if (!parsed.success || moved === undefined) return { outcome: 'unmapped', entry: opened };

  return {
    outcome: 'rewritten',
    entry: { ...opened, spawnedAt: { ...parsed.data, cursor: moved } },
  };
}
