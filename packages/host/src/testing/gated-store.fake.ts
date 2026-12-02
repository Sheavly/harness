import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import type { ConversationId } from '@sheavly/protocol/server/server.types';

/** The calls of a store a test can hold. */
type Held = 'list' | 'delete' | 'rename';

/**
 * Test-only: a `MemoryConversationStore` whose `list`, `delete` or `rename` can be held, so a test
 * can have a reopen, a delete or a rename in the middle of its work while another call arrives.
 */
export class GatedStore extends MemoryConversationStore {
  readonly #gates = new Map<Held, Promise<undefined>>();
  readonly #reached = new Map<Held, PromiseWithResolvers<undefined>>();

  /**
   * Holds every following `call` until `release()`. `reached` settles once one is waiting.
   */
  hold(call: Held): { release: () => void; reached: Promise<void> } {
    const gate = Promise.withResolvers<undefined>();
    const reached = Promise.withResolvers<undefined>();

    this.#gates.set(call, gate.promise);
    this.#reached.set(call, reached);

    return {
      release: () => {
        this.#gates.delete(call);
        gate.resolve(undefined);
      },
      reached: reached.promise,
    };
  }

  override async list() {
    await this.#wait('list');

    return super.list();
  }

  override async delete(id: ConversationId): Promise<void> {
    await this.#wait('delete');
    await super.delete(id);
  }

  override async rename(params: { id: ConversationId; title: string }): Promise<void> {
    await this.#wait('rename');
    await super.rename(params);
  }

  async #wait(call: Held): Promise<void> {
    this.#reached.get(call)?.resolve(undefined);
    await this.#gates.get(call);
  }
}
