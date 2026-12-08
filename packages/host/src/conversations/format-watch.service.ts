import type { ConversationId } from '@sheavly/protocol/server/server.types';

/** One caller following a conversation's upgrade: where its counts go, and whether one finished. */
type Following = {
  onProgress: (progress: { done: number; total?: number | undefined }) => void;
  upgraded: boolean;
};

/**
 * Where an app tells the host about the upgrades of stored conversations that something other than
 * the host runs: the host does not depend on the store that runs the format chain, so the app that
 * holds both makes one `FormatWatch`, gives it to `Conversations` and calls `progress` and
 * `upgraded` from the store's own reports. `Conversations` follows an id while it migrates it, so
 * the progress the command shows is the chain's, and an upgrade that finished meanwhile counts as
 * the command's migration. Counts only; nothing a conversation holds passes through here.
 */
export class FormatWatch {
  readonly #following = new Map<ConversationId, Set<Following>>();

  /** The app tells how far the step upgrading `id` is. */
  progress(params: { id: ConversationId; done: number; total?: number | undefined }): void {
    const { id, ...progress } = params;

    for (const following of this.#following.get(id) ?? []) following.onProgress(progress);
  }

  /** The app tells that the upgrade of `id` ran its steps to the end. */
  upgraded(id: ConversationId): void {
    for (const following of this.#following.get(id) ?? []) following.upgraded = true;
  }

  /**
   * Starts following `id`: `onProgress` hears each report from now on. `stop` ends it, whichever
   * way the caller's work ended, and answers whether an upgrade of `id` finished while it followed.
   */
  follow(params: { id: ConversationId; onProgress: Following['onProgress'] }): {
    stop: () => boolean;
  } {
    const { id, onProgress } = params;
    const following: Following = { onProgress, upgraded: false };
    const all = this.#following.get(id) ?? new Set<Following>();

    all.add(following);
    this.#following.set(id, all);

    return {
      stop: () => {
        all.delete(following);

        if (all.size === 0 && this.#following.get(id) === all) this.#following.delete(id);

        return following.upgraded;
      },
    };
  }
}
