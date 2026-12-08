import type { LegacyStreamEntry } from '@sheavly/core/store/legacy-stream.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { FileConversationStore } from '../conversation-store/conversation-store.service.js';

/**
 * Test-only: the real file store that counts how many times a stream was opened for migration
 * (`streamReads`), so a test can say how often an upgrade read a stream. It changes nothing else.
 */
export class StreamReadCountingStore extends FileConversationStore {
  /** How many times `streamForMigration` was called on this store. */
  streamReads = 0;

  override streamForMigration(params: {
    id: ConversationId;
    onSkipped?: ((label: string) => void) | undefined;
  }): AsyncGenerator<LegacyStreamEntry> {
    this.streamReads += 1;

    return super.streamForMigration(params);
  }
}
