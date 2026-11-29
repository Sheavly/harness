import type { ItemId } from '@sheavly/protocol/item/item.types';
import type { SubscribeFrame } from '@sheavly/protocol/subscription/subscription.types';
import { describeEvents } from '@sheavly/runtime/testing/item-events.fake';
import { plain } from './subscription-world.fake.js';

/**
 * Test-only: frames as lines. A live frame is `live` and what its item event says (as
 * `describeEvents` has it); any other is as `plain` has it: `type cursor`, or `end:reason cursor`.
 */
export const shown = (frames: readonly SubscribeFrame[]): string[] =>
  frames.map((frame) =>
    frame.type === 'live'
      ? `live ${describeEvents([frame.event]).join('')}`
      : plain([frame]).join(''),
  );

/**
 * Test-only: what a reader that draws an agent's messages from `live` frames holds, by the offset
 * rule: a message starts empty; a delta wholly drawn is dropped, one that starts inside what is
 * drawn adds the part past it, one that starts at its end adds it all, and one past its end (a gap)
 * adds nothing, since the completed item, which holds the whole text, fills it in; a start for a
 * message already started changes nothing. Text only grows: a terminal cannot unprint it.
 */
export class ItemReader {
  readonly #texts = new Map<ItemId, string>();

  /** Takes each of `frames` in order; what is not a live frame is not for this reader. */
  feed(frames: readonly SubscribeFrame[]): void {
    for (const frame of frames) {
      if (frame.type !== 'live') continue;

      const { event } = frame;

      if (event.type === 'item_started') {
        if (event.kind === 'message' && !this.#texts.has(event.itemId)) {
          this.#texts.set(event.itemId, '');
        }

        continue;
      }

      const drawn = this.#texts.get(event.itemId);

      if (drawn === undefined || event.offset > drawn.length) continue;

      this.#texts.set(event.itemId, drawn + event.text.slice(drawn.length - event.offset));
    }
  }

  /** The text drawn of message `id`; undefined for one never started. */
  textOf(id: ItemId): string | undefined {
    return this.#texts.get(id);
  }
}
