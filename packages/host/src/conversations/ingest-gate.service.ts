import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { MAX_CONCURRENT_INGESTS } from './conversations.constants.js';
import { FifoSlots } from './fifo-slots.service.js';

/**
 * Where the attachments of prompts are decoded, checked and stored, so a client cannot hold the
 * host's memory and disk busy with many uploads at once. A conversation ingests one prompt's files
 * at a time, in the order the prompts came (so queued lines keep their order), and the host
 * ingests at most `MAX_CONCURRENT_INGESTS` across all of its conversations. Both wait in a first
 * come, first served line and stop waiting when the request's signal aborts, which rejects with
 * its reason: nothing is refused for being busy, so a burst is slow, never lost.
 */
export class IngestGate {
  readonly #everywhere: FifoSlots;
  readonly #turns = new Map<ConversationId, FifoSlots>();

  constructor(params: { limit?: number } = {}) {
    this.#everywhere = new FifoSlots(params.limit ?? MAX_CONCURRENT_INGESTS);
  }

  /**
   * Runs `work` once it is conversation `id`'s turn and the host has a free slot, and gives both
   * back when it ends, however it ends. The conversation's turn is taken first, so a conversation
   * never holds more than one slot while it waits for one.
   */
  async run<T>(params: {
    id: ConversationId;
    signal?: AbortSignal | undefined;
    work: () => Promise<T>;
  }): Promise<T> {
    const { id, signal, work } = params;
    const turns = this.#turnsOf(id);
    let endTurn: (() => void) | undefined;

    // The turn is taken inside the `try`: an aborted signal makes `acquire` throw, and the entry
    // `#turnsOf` made for it must not stay in the map.
    try {
      endTurn = await turns.acquire(signal);

      const freeSlot = await this.#everywhere.acquire(signal);

      try {
        return await work();
      } finally {
        freeSlot();
      }
    } finally {
      endTurn?.();
      if (turns.idle) this.#turns.delete(id);
    }
  }

  /** How many conversations hold or wait for a turn: none once every prompt has left. */
  get tracked(): number {
    return this.#turns.size;
  }

  #turnsOf(id: ConversationId): FifoSlots {
    const found = this.#turns.get(id);

    if (found) return found;

    const made = new FifoSlots(1);

    this.#turns.set(id, made);

    return made;
  }
}
