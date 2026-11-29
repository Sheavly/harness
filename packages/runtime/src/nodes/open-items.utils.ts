import { MAX_ITEM_TEXT_CHARS } from '@sheavly/protocol/item/item.constants';
import type { ItemEvent, ItemId } from '@sheavly/protocol/item/item.types';
import { MAX_OPEN_TOOL_ITEMS } from './nodes.constants.js';
import type { OpenItem, PendingDelta, StartedEvent } from './nodes.types.js';

/** The open item a started event opens: undefined for reasoning, which is born whole and never open. */
export function openItemOf(started: StartedEvent): OpenItem | undefined {
  if (started.kind === 'message') return { kind: 'message', started, text: '', tracking: true };

  if (started.kind === 'tool_call') return { kind: 'tool_call', started };

  return undefined;
}

/** Whether `items` has room for one more tool call: a message is bounded by being one for each agent. */
export function hasRoomForTool(items: readonly OpenItem[]): boolean {
  return items.filter((item) => item.kind === 'tool_call').length < MAX_OPEN_TOOL_ITEMS;
}

/** Whether `delta` continues the text held for the same item, with no gap and no overlap. */
export function continuesWindow(params: {
  window: Pick<PendingDelta, 'itemId' | 'offset' | 'text'>;
  delta: { itemId: ItemId; offset: number };
}): boolean {
  const { window, delta } = params;

  return delta.itemId === window.itemId && delta.offset === window.offset + window.text.length;
}

/**
 * A message's text after `delta`, and whether the text is still the whole of what was heard: a
 * delta that does not follow the text held, or would take it past `MAX_ITEM_TEXT_CHARS`, stops the
 * tracking, and the text stays as it was. A snapshot then holds less than the message has, which
 * a reader's offset rule takes as a gap, and the completed item fills.
 */
export function grownText(params: {
  item: Extract<OpenItem, { kind: 'message' }>;
  delta: { offset: number; text: string };
}): { text: string; tracking: boolean } {
  const { item, delta } = params;
  const fits =
    item.tracking &&
    delta.offset === item.text.length &&
    item.text.length + delta.text.length <= MAX_ITEM_TEXT_CHARS;

  return fits
    ? { text: item.text + delta.text, tracking: true }
    : { text: item.text, tracking: false };
}

/**
 * What a subscriber that starts now is told of `items`, in the order they started: each item's
 * `item_started` and, for a message with text so far, one `item_delta` at offset 0 carrying all of
 * it, which a reader that has part of it drops by offset.
 */
export function snapshotOf(items: readonly OpenItem[]): ItemEvent[] {
  return items.flatMap((item): ItemEvent[] => {
    if (item.kind === 'tool_call' || item.text === '') return [item.started];

    return [
      item.started,
      { type: 'item_delta', itemId: item.started.itemId, offset: 0, text: item.text },
    ];
  });
}
