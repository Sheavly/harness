import type { FormatReason } from '@sheavly/core/store/format.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { MAX_REMEMBERED_REFUSALS } from './format-chain.constants.js';

/** What is told once: a refusal's reason, or `skipped:<step>` for an optional step that failed. */
type Told = FormatReason | `skipped:${string}`;

/**
 * Which refusals were already told, per conversation, so a conversation that is asked for again and
 * again (a UI that polls it) is told once for each reason, not at every call. Refusals are not
 * cached by the store, so a repaired file is picked up; only the telling is. Bounded: at most
 * `MAX_REMEMBERED_REFUSALS` conversations are kept, and the oldest is forgotten first, which can
 * only tell a reason once more.
 */
export class RefusalMemory {
  readonly #told = new Map<ConversationId, Set<Told>>();

  /** Whether `reason` for conversation `id` is new, remembering it either way. */
  isFirst(params: { id: ConversationId; reason: Told }): boolean {
    const { id, reason } = params;
    const reasons = this.#told.get(id) ?? this.#add(id);

    if (reasons.has(reason)) return false;

    reasons.add(reason);

    return true;
  }

  /** Forgets conversation `id`: it became current or was deleted, so a new refusal is news. */
  forget(id: ConversationId): void {
    this.#told.delete(id);
  }

  #add(id: ConversationId): Set<Told> {
    const oldest = this.#told.keys().next();

    if (this.#told.size >= MAX_REMEMBERED_REFUSALS && !oldest.done) this.#told.delete(oldest.value);

    const reasons = new Set<Told>();

    this.#told.set(id, reasons);

    return reasons;
  }
}
