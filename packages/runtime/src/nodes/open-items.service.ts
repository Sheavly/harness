import { MAX_ITEM_TEXT_CHARS } from '@sheavly/protocol/item/item.constants';
import type { ItemEvent } from '@sheavly/protocol/item/item.types';
import { TEXT_DELTA_WINDOW_MS } from './nodes.constants.js';
import type { OpenChannelItems, StartedEvent } from './nodes.types.js';
import {
  continuesWindow,
  grownText,
  hasRoomForTool,
  openItemOf,
  snapshotOf,
} from './open-items.utils.js';

type Delta = Extract<ItemEvent, { type: 'item_delta' }>;

/**
 * The items of each agent channel that have started and not completed, and what is sent live of
 * them (`tell`, which must not throw). A message and a tool call are told when they start; a
 * message's deltas are coalesced in the window the stored text uses (`TEXT_DELTA_WINDOW_MS`):
 * consecutive deltas of one item that follow each other become one, with the first's offset, and
 * what is held is told before anything else of the channel is, so the order is the order things
 * happened in. A completed item is not told: it is the stored entry's. It only closes the item
 * here, after the window was told. Reasoning is born whole, so it is ignored.
 *
 * Bounds, so what a snapshot holds is bounded: one open message (a second start replaces it), at
 * most `MAX_OPEN_TOOL_ITEMS` open tool calls (one past it is not tracked, told or in a snapshot),
 * and a message's text up to `MAX_ITEM_TEXT_CHARS`. An item that is not tracked is ignored in
 * every later event.
 *
 * The timer is only a window: it does not keep the process alive, and `flush` ends it.
 */
export class OpenItems {
  readonly #channels = new Map<string, OpenChannelItems>();
  readonly #tell: (params: { channel: string; event: ItemEvent }) => void;

  constructor(tell: (params: { channel: string; event: ItemEvent }) => void) {
    this.#tell = tell;
  }

  /** An item event of `channel`. An item it cannot place is ignored; it has no throwing path for one the loop makes. */
  hear(params: { channel: string; event: ItemEvent }): void {
    const { channel, event } = params;

    if (event.type === 'item_started') this.#start({ channel, started: event });
    else if (event.type === 'item_delta') this.#grow({ channel, delta: event });
    else this.#complete({ channel, itemId: event.item.id });
  }

  /** What a subscriber that starts now is told of `channel`'s open items, window text included. */
  snapshot(channel: string): ItemEvent[] {
    return snapshotOf(this.#channels.get(channel)?.items ?? []);
  }

  /** Tells the delta `channel` holds, if any, before whatever must come after it. */
  flush(channel: string): void {
    const state = this.#channels.get(channel);
    const window = state?.window;

    if (!state || !window) return;

    clearTimeout(window.timer);
    state.window = undefined;
    this.#tell({
      channel,
      event: {
        type: 'item_delta',
        itemId: window.itemId,
        offset: window.offset,
        text: window.text,
      },
    });
  }

  /** Tells what every channel holds. */
  flushAll(): void {
    for (const channel of [...this.#channels.keys()]) this.flush(channel);
  }

  /** Tells what `channel` holds, then forgets its open items: its run or its node is over. */
  drop(channel: string): void {
    this.flush(channel);
    this.#channels.delete(channel);
  }

  #start(params: { channel: string; started: StartedEvent }): void {
    const { channel, started } = params;
    const item = openItemOf(started);

    // Whatever starts comes after the text before it.
    this.flush(channel);

    if (!item) return;

    const state = this.#stateOf(channel);

    if (state.items.some((open) => open.started.itemId === started.itemId)) return;

    if (item.kind === 'tool_call' && !hasRoomForTool(state.items)) return;

    // The loop never starts a second message while one is open: the new one stands for it.
    if (item.kind === 'message') {
      state.items = state.items.filter((open) => open.kind !== 'message');
    }

    state.items.push(item);
    this.#tell({ channel, event: started });
  }

  #grow(params: { channel: string; delta: Delta }): void {
    const { channel, delta } = params;
    const item = this.#channels
      .get(channel)
      ?.items.find((open) => open.started.itemId === delta.itemId);

    if (item?.kind !== 'message' || delta.text === '') return;

    // A message holds at most `MAX_ITEM_TEXT_CHARS`, and so does a frame (offset and text): a delta
    // that ends past it is not one the loop makes, and it is neither held nor told, so a window,
    // which only joins deltas that follow each other, never passes it.
    if (delta.offset + delta.text.length > MAX_ITEM_TEXT_CHARS) return;

    Object.assign(item, grownText({ item, delta }));
    this.#hold({ channel, delta });
  }

  /** Adds `delta` to the window it continues, or tells that one and starts another for it. */
  #hold(params: { channel: string; delta: Delta }): void {
    const { channel, delta } = params;
    const window = this.#channels.get(channel)?.window;

    if (window && continuesWindow({ window, delta })) {
      window.text += delta.text;

      return;
    }

    this.flush(channel);

    const timer = setTimeout(() => {
      this.flush(channel);
    }, TEXT_DELTA_WINDOW_MS);

    timer.unref();

    const state = this.#stateOf(channel);

    state.window = { itemId: delta.itemId, offset: delta.offset, text: delta.text, timer };
  }

  /** A completed item is the stored entry's, not told live: the text before it is, and it closes. */
  #complete(params: { channel: string; itemId: StartedEvent['itemId'] }): void {
    const { channel, itemId } = params;
    const state = this.#channels.get(channel);

    if (!state) return;

    if (state.window?.itemId === itemId) this.flush(channel);

    state.items = state.items.filter((open) => open.started.itemId !== itemId);
  }

  #stateOf(channel: string): OpenChannelItems {
    const held = this.#channels.get(channel);

    if (held) return held;

    const state: OpenChannelItems = { items: [] };

    this.#channels.set(channel, state);

    return state;
  }
}
