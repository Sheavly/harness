import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { CHANNEL_LAYOUT_VERSION } from './conversations.constants.js';

/** One caller following a conversation's upgrade: where its counts go. */
type Following = {
  onProgress: (progress: { done: number; total?: number | undefined }) => void;
};

/**
 * Where an app tells the host about the upgrades of stored conversations that something other than
 * the host runs: the host does not depend on the store that runs the format chain, so the app that
 * holds both makes one `FormatWatch`, gives it to `Conversations` and calls `progress` from the
 * store's own reports. `Conversations` follows an id while it migrates it, so the progress the
 * command shows is the chain's. Counts only; nothing a conversation holds passes through here.
 */
export class FormatWatch {
  readonly #following = new Map<ConversationId, Set<Following>>();

  /**
   * The app tells how far the step upgrading `id` is, the step going from format version `from`.
   * Only the steps below the channel layout (`CHANNEL_LAYOUT_VERSION`) are heard: the ones after
   * it change nothing the stored migration reports.
   */
  progress(params: {
    id: ConversationId;
    from: number;
    done: number;
    total?: number | undefined;
  }): void {
    const { id, from, ...progress } = params;

    if (from >= CHANNEL_LAYOUT_VERSION) return;

    for (const following of this.#following.get(id) ?? []) following.onProgress(progress);
  }

  /** Starts following `id`: `onProgress` hears each report from now on. `stop` ends it, whichever way the caller's work ended. */
  follow(params: { id: ConversationId; onProgress: Following['onProgress'] }): {
    stop: () => void;
  } {
    const { id, onProgress } = params;
    const following: Following = { onProgress };
    const all = this.#following.get(id) ?? new Set<Following>();

    all.add(following);
    this.#following.set(id, all);

    return {
      stop: () => {
        all.delete(following);

        if (all.size === 0 && this.#following.get(id) === all) this.#following.delete(id);
      },
    };
  }
}
