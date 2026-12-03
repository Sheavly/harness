import type { AttachedSource } from '@sheavly/client/attach/attach.types';
import { TREE_CHANNEL_NAME } from '@sheavly/protocol/node/node.constants';
import type { LiveFrame } from '@sheavly/protocol/subscription/subscription.types';
import type { TreeChannelEntry, TreeView } from '@sheavly/protocol/tree/tree.types';
import { applyTreeEntry, emptyTree } from '@sheavly/protocol/tree/tree.utils';
import {
  itemOfLiveFrame,
  itemsOfAttachedEntry,
  mainLineageOf,
} from '../transcript/transcript.utils.js';
import type { Renderer } from './render.service.js';

const isTreeEntry = (entry: AttachedSource): entry is TreeChannelEntry =>
  entry.channel === TREE_CHANNEL_NAME;

/**
 * Draws a conversation followed through its channels the way the chat draws it: the entries of
 * the tree and of the main agent's channel go through the item path (`itemsOfAttachedEntry`, then
 * `Renderer.item`), each with the tree as it stood before and after it, which it folds as the
 * tree's entries arrive; what an item says as it happens (`live`) is drawn for the main agent too.
 * The channels of sub-agents and commands are not drawn: the tree's cards say what they did. Feed
 * it every entry in the order they arrive.
 */
export class EntryDrawing {
  #tree: TreeView = emptyTree();

  constructor(private readonly renderer: Renderer) {}

  /** Draws what `entry` shows. */
  entry(entry: AttachedSource): void {
    const before = this.#tree;

    if (isTreeEntry(entry)) this.#tree = applyTreeEntry({ tree: before, entry });

    if (entry.channel !== TREE_CHANNEL_NAME && !this.#isMain(entry.channel)) return;

    for (const item of itemsOfAttachedEntry({ entry, before, after: this.#tree })) {
      this.renderer.item(item);
    }
  }

  /** Draws what an item of the main agent says as it happens. */
  live(frame: LiveFrame): void {
    if (this.#isMain(frame.channel)) this.renderer.item(itemOfLiveFrame(frame));
  }

  #isMain(channel: string): boolean {
    return mainLineageOf(this.#tree).some((id) => id === channel);
  }
}
