import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { ConversationsError } from '../errors/conversations.errors.js';
import type { BodyRead, BodyReaderLimits, UploadTicket } from './body-readers.types.js';
import {
  MAX_CONCURRENT_BODY_READS,
  MAX_UPLOADS_IN_FLIGHT,
  MAX_UPLOADS_PER_CONVERSATION,
} from './conversations.constants.js';
import { FifoSlots } from './fifo-slots.service.js';

/** One conversation's uploads: how many are held, and the lock that lets one read at a time. */
type ConversationUploads = { held: number; reading: FifoSlots };

/**
 * The stage an upload's body is read in, ahead of the ingest gate, so a slow or stalled client
 * holds a reader slot and never an ingest slot or its conversation's turn. A conversation reads
 * one body at a time and the host reads at most `MAX_CONCURRENT_BODY_READS` in all, in the order
 * they came; a wait ends when the request's signal aborts. The slot stays held after the read until
 * the caller gives it back (`BodyRead.freeReader`), which it does once it has an ingest slot, so
 * the bodies buffered in memory are bounded by the readers and not by how many clients wait.
 *
 * Uploads are also counted from `admit` to the end of the upload: past
 * `MAX_UPLOADS_PER_CONVERSATION` for one conversation, or `MAX_UPLOADS_IN_FLIGHT` in all, a new
 * one is refused at once (`busy`), so waiting sockets cannot pile up.
 */
export class BodyReaders {
  readonly #readers: FifoSlots;
  readonly #perConversation: number;
  readonly #inFlight: number;
  readonly #uploads = new Map<ConversationId, ConversationUploads>();
  #held = 0;

  constructor(limits: BodyReaderLimits = {}) {
    this.#readers = new FifoSlots(limits.reads ?? MAX_CONCURRENT_BODY_READS);
    this.#perConversation = limits.perConversation ?? MAX_UPLOADS_PER_CONVERSATION;
    this.#inFlight = limits.inFlight ?? MAX_UPLOADS_IN_FLIGHT;
  }

  /** How many uploads the host holds now, reading or waiting: none once every upload has ended. */
  get held(): number {
    return this.#held;
  }

  /**
   * Takes up an upload of conversation `id`. The caller ends it (`UploadTicket.end`) however it
   * ends.
   *
   * @throws ConversationsError `busy` when the conversation or the host holds as many as it takes.
   */
  admit(id: ConversationId): UploadTicket {
    const current = this.#uploads.get(id);

    if (this.#held >= this.#inFlight || (current?.held ?? 0) >= this.#perConversation) {
      throw new ConversationsError({
        reason: 'busy',
        message:
          'The host is taking as many uploads as it can for now: nothing was read. Ask again shortly.',
      });
    }

    const uploads = current ?? { held: 0, reading: new FifoSlots(1) };

    uploads.held += 1;
    this.#held += 1;
    this.#uploads.set(id, uploads);

    let ended = false;

    return {
      readBody: ({ signal, read }) => this.#read({ uploads, signal, read }),
      end: () => {
        if (ended) return;
        ended = true;
        uploads.held -= 1;
        this.#held -= 1;
        if (uploads.held === 0) this.#uploads.delete(id);
      },
    };
  }

  async #read(params: {
    uploads: ConversationUploads;
    signal: AbortSignal;
    read: () => Promise<Uint8Array>;
  }): Promise<BodyRead> {
    const { uploads, signal, read } = params;
    // The conversation's own lock first, so it never holds a reader slot while it waits for it.
    const endTurn = await uploads.reading.acquire(signal);

    try {
      const freeReader = await this.#readers.acquire(signal);

      try {
        return { bytes: await read(), freeReader };
      } catch (caughtError) {
        freeReader();

        throw caughtError;
      }
    } finally {
      endTurn();
    }
  }
}
