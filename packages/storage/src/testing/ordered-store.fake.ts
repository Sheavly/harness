import type { HistoryLog } from '@sheavly/core/store/store.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { SessionId } from '@sheavly/protocol/session/session.types';
import { FormatRunner } from '../conversation-format/format-runner.service.js';
import type { FormatUpgrade } from '../conversation-format/format-upgrade.types.js';
import { FileConversationStore } from '../conversation-store/conversation-store.service.js';

/**
 * Test-only: a raw store that notes the `seq` of each history record at the moment the raw log is
 * asked to append it (`order`), and can hold a delete half way (`holdDelete`), so a test sees the
 * order calls reach the raw store in and what the decorated store does while a delete runs.
 */
export class RecordingStore extends FileConversationStore {
  /** The `seq` of every record handed to a raw history `append`, in the order it was handed. */
  readonly order: number[] = [];
  /** Settles when a delete has reached the raw store. */
  readonly deleteReached = Promise.withResolvers<undefined>();
  #held: Promise<void> | undefined;

  override history(params: { id: ConversationId; session?: SessionId | undefined }): HistoryLog {
    const log = super.history(params);

    return {
      read: (from?: number) => log.read(from),
      append: async (records) => {
        for (const record of records) this.order.push(record.seq);

        await log.append(records);
      },
    };
  }

  /** Makes the next delete wait, once it has reached the raw store, until the returned function is called. */
  holdDelete(): () => void {
    const held = Promise.withResolvers<undefined>();

    this.#held = held.promise;

    return () => held.resolve(undefined);
  }

  override async delete(id: ConversationId): Promise<void> {
    this.deleteReached.resolve(undefined);
    await this.#held;
    await super.delete(id);
  }
}

/** Test-only: a runner that counts how often it was asked to make a conversation current. */
export class ObservedRunner extends FormatRunner {
  /** How many times `makeCurrent` was called: each call is a read of the conversation's version file. */
  calls = 0;

  override async makeCurrent(id: ConversationId): Promise<FormatUpgrade> {
    this.calls += 1;

    return super.makeCurrent(id);
  }
}

/**
 * Test-only: a runner whose `makeCurrent` settles when `release()` is called and reads nothing, so
 * a test decides at which microtask a conversation becomes current. It finds every conversation
 * at version 0, current.
 */
export class GatedRunner extends ObservedRunner {
  readonly #gate = Promise.withResolvers<undefined>();

  release(): void {
    this.#gate.resolve(undefined);
  }

  override async makeCurrent(): Promise<FormatUpgrade> {
    this.calls += 1;
    await this.#gate.promise;

    return { from: 0, to: 0, steps: 0, current: true };
  }
}
