import type { NodeId } from '@sheavly/protocol/node/node.types';
import type { ChatItem } from '../transcript/transcript.types.js';
import { MAX_NODE_TITLES } from './chat.constants.js';

/**
 * The titles of the cards this terminal has drawn, by the id of the node each is of: a sub-agent's
 * and an extension node's. A view anchored to a node is labelled with its card's title when this
 * terminal knows the card, so what a terminal knows is what it has heard (a resumed conversation's
 * replay included) and no more. Bounded: the card heard longest ago is forgotten first, and a
 * card heard again is the newest. The titles are the backend's or the model's, as they came.
 */
export class NodeTitles {
  readonly #titles = new Map<NodeId, string>();

  /** Keeps the title of the card `item` draws, when it is one. */
  remember(item: ChatItem): void {
    const card = cardOf(item);

    if (!card) return;

    // Taken out first so the entry is the newest, whether it was there or not.
    this.#titles.delete(card.id);
    this.#titles.set(card.id, card.title);

    const [oldest] = this.#titles.keys();

    if (this.#titles.size > MAX_NODE_TITLES && oldest !== undefined) this.#titles.delete(oldest);
  }

  /** The title of the card of `node`, or none when this terminal has not heard one. */
  titleOf(node: NodeId): string | undefined {
    return this.#titles.get(node);
  }
}

/** The id and title of the card `item` draws, or none for an item that draws no card. */
function cardOf(item: ChatItem): { id: NodeId; title: string } | undefined {
  if (item.type === 'agent') return item.agent;
  if (item.type === 'extension_node') return item.node;

  return undefined;
}
