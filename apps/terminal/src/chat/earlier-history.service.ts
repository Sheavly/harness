import type { EarlierCursors } from '@sheavly/client/attach/attach.types';
import { cursorNumber } from '@sheavly/protocol/channel/channel.utils';
import type { ChatItem } from '../transcript/transcript.types.js';
import { itemsOfAttachedEntry } from '../transcript/transcript.utils.js';
import type { EarlierLoader } from './chat.types.js';

/**
 * What a chat that replayed only the end of a long history can still load of the rest: the
 * cursor of the first entry it holds in each channel, and the page of entries before them each
 * call of `next` reads. A page that fails (the conversation closed, a refusal) throws and loses
 * nothing: `next` can be called again from the same place.
 */
export class EarlierHistory {
  readonly #load: EarlierLoader;
  #earlier: EarlierCursors;

  constructor(params: { earlier: EarlierCursors; load: EarlierLoader }) {
    this.#earlier = params.earlier;
    this.#load = params.load;
  }

  /** How many entries are still before what is held, over every channel: each is numbered from 0. */
  get remaining(): number {
    return [...this.#earlier.values()].reduce((sum, cursor) => sum + cursorNumber(cursor), 0);
  }

  /** The items of the next page of entries, oldest first, which `remaining` no longer counts. */
  async next(): Promise<ChatItem[]> {
    const page = await this.#load(this.#earlier);

    this.#earlier = page.earlier;

    return page.entries.flatMap((entry) => itemsOfAttachedEntry(entry));
  }
}
