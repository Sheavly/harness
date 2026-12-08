import { now } from '@sheavly/core/clock/clock.helper';
import type { ConversationFormatError } from '@sheavly/core/errors/format.errors';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import {
  FAILED_UPGRADE_MEMORY_MS,
  MAX_REMEMBERED_FAILED_UPGRADES,
} from './format-chain.constants.js';

type Failed = { evidence: string; error: ConversationFormatError; at: number };

/**
 * The upgrades that failed, per conversation, with the evidence (`readUpgradeEvidence`) the
 * failure was found in, so a conversation that is asked for again and again (a UI that polls it)
 * is answered with the same refusal and its stream is not re-read up to the damage each time. A
 * failure is recalled only while the evidence is the same and for `FAILED_UPGRADE_MEMORY_MS`; a
 * repaired file, or a minute, makes the next call try again. Only a failed step is kept, never a
 * refusal for the version. Bounded as `RefusalMemory` is: at most `MAX_REMEMBERED_FAILED_UPGRADES`
 * conversations, the oldest forgotten first, which can only cost one more attempt.
 */
export class FailedUpgradeMemory {
  readonly #failed = new Map<ConversationId, Failed>();

  /** The failure remembered for `id` that `evidence` still matches, else none (and it is forgotten). */
  recall(params: { id: ConversationId; evidence: string }): ConversationFormatError | undefined {
    const { id, evidence } = params;
    const failed = this.#failed.get(id);

    if (!failed) return undefined;

    if (failed.evidence === evidence && now() - failed.at < FAILED_UPGRADE_MEMORY_MS) {
      return failed.error;
    }

    this.#failed.delete(id);

    return undefined;
  }

  /** Remembers that the upgrade of `id` failed with `error`, found in `evidence`. */
  remember(params: { id: ConversationId; evidence: string; error: ConversationFormatError }): void {
    const { id, evidence, error } = params;
    const oldest = this.#failed.keys().next();

    this.#failed.delete(id);

    if (this.#failed.size >= MAX_REMEMBERED_FAILED_UPGRADES && !oldest.done) {
      this.#failed.delete(oldest.value);
    }

    this.#failed.set(id, { evidence, error, at: now() });
  }

  /** Forgets conversation `id`: it became current or was deleted. */
  forget(id: ConversationId): void {
    this.#failed.delete(id);
  }
}
