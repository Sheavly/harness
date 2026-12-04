import type { LeftoverFile } from '@sheavly/core/attachment/attachment.types';
import type {
  AttachmentInput,
  AttachmentRef,
  StoredAttachment,
} from '@sheavly/protocol/attachment/attachment.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { discardFiles, ingestPromptAttachments, refusedByStop } from './attachments.helper.js';
import { ingestUploaded, refuseUntakenType } from './upload.helper.js';
import type { UploadedFile } from './upload.types.js';
import { BodyReaders } from './body-readers.service.js';
import type { BodyReaderLimits } from './body-readers.types.js';
import { IngestGate } from './ingest-gate.service.js';
import type { LiveConversation, PromptFailure } from './conversations.types.js';
import type { StorageChecks } from './inputs.types.js';

/** What `store` is given. */
type StoreParams = {
  id: ConversationId;
  live: LiveConversation;
  inputs: readonly AttachmentInput[] | undefined;
  signal?: AbortSignal | undefined;
  /**
   * Told the references the prompt names, as they are looked up (`ingestPromptAttachments`): the
   * caller ends its own claim on those files there, since the prompt may hold them in a message.
   */
  referenced?: ((refs: readonly AttachmentRef[]) => void) | undefined;
};

/** The failure the app is told when files of a stopped prompt could not be deleted. */
function leftoverFailure(leftovers: readonly LeftoverFile[]): AggregateError {
  return new AggregateError(
    leftovers.map(({ cause }) => cause),
    `${leftovers.length} file(s) stored for a stopped prompt could not be deleted: ${leftovers
      .map(({ attachment }) => attachment)
      .join(', ')}`,
  );
}

/**
 * Where the host stores a prompt's files, and takes back the ones nobody keeps. Storing goes
 * through the `IngestGate`, so a client cannot make the host work on many uploads at once; deleting
 * never throws, and a file the store cannot delete is told to the app (`onFailure`), not hidden.
 */
export class PromptFiles {
  readonly #gate = new IngestGate();
  readonly #readers: BodyReaders;
  readonly #storage: Pick<StorageChecks, 'settled' | 'assertHealthy'>;
  readonly #onFailure: ((failure: PromptFailure) => void) | undefined;

  constructor(params: {
    /**
     * `settled` resolves once conversation `id` is stored, which a file store needs before it keeps
     * files; `assertHealthy` refuses an upload to a conversation whose storage failed, as a prompt
     * is, before its body is read.
     */
    storage: Pick<StorageChecks, 'settled' | 'assertHealthy'>;
    onFailure?: ((failure: PromptFailure) => void) | undefined;
    /** The reader stage's bounds, each its constant when left out (a test sets smaller ones). */
    uploads?: BodyReaderLimits | undefined;
  }) {
    this.#readers = new BodyReaders(params.uploads);
    this.#storage = params.storage;
    this.#onFailure = params.onFailure;
  }

  /**
   * Stores the files of a prompt of conversation `id` once it is the conversation's turn and the
   * host has a free slot, all or nothing (see `ingestPromptAttachments`); none for a prompt with no
   * files, at once. Rejects with the signal's reason when it aborts, in the line or while storing.
   */
  store(params: StoreParams): Promise<StoredAttachment[]> {
    const { id, live, inputs, signal, referenced } = params;

    // A prompt of text only has nothing to store, so it neither waits for a turn nor notices a stop.
    if (inputs === undefined || inputs.length === 0) return Promise.resolve([]);

    return this.#gate.run({
      id,
      signal,
      work: () =>
        ingestPromptAttachments({
          live,
          inputs,
          signal,
          ready: () => this.#storage.settled(id),
          onReferenced: referenced,
          // An abort's failure is thrown as it is, so a file it could not take back is told here.
          onLeftover: (leftovers) => this.#onFailure?.({ id, error: leftoverFailure(leftovers) }),
        }),
    });
  }

  /**
   * Stores one uploaded file of conversation `id` through the same type check and quota as a
   * prompt's file. The body is read first, through the reader stage (`BodyReaders`: one body per
   * conversation at a time, `MAX_CONCURRENT_BODY_READS` in all, so `read` is called only on its
   * turn), and only once it is in memory does the upload take its turn in the ingest gate: the
   * network never holds an ingest slot or the conversation's turn. A reader slot is kept until the
   * ingest slot is won, so at most `MAX_CONCURRENT_BODY_READS` bodies are being read or waiting and
   * `MAX_CONCURRENT_INGESTS` being stored: the worst case in memory, whatever the clients do.
   *
   * A media type the run does not take, or a conversation that keeps no attachments, is refused
   * before anything is read, and so is an upload past the caps on uploads held (`busy`). A request
   * that goes away (`signal` aborts) in any line, while reading or while storing leaves nothing
   * stored and is refused with `refusedByStop`'s reason, whatever `read` threw.
   */
  async upload(params: {
    id: ConversationId;
    live: LiveConversation;
    file: UploadedFile;
    read: () => Promise<Uint8Array>;
    signal: AbortSignal;
  }): Promise<StoredAttachment> {
    const { id, live, file, read, signal } = params;

    this.#storage.assertHealthy(id);
    refuseUntakenType({ live, mediaType: file.mediaType });

    const ticket = this.#readers.admit(id);
    let freeReader: (() => void) | undefined;

    try {
      const body = await ticket.readBody({ signal, read });

      freeReader = body.freeReader;

      return await this.#gate.run({
        id,
        signal,
        work: () => {
          // The bytes are in the ingest slot's hands now: the next body may be read.
          body.freeReader();

          return ingestUploaded({
            live,
            file,
            bytes: body.bytes,
            signal,
            ready: () => this.#storage.settled(id),
            onLeftover: (leftovers) => this.#onFailure?.({ id, error: leftoverFailure(leftovers) }),
          });
        },
      });
    } catch (caughtError) {
      if (signal.aborted) throw refusedByStop(caughtError);

      throw caughtError;
    } finally {
      // A body that never won its ingest slot (aborted in the gate's line) still holds its reader.
      freeReader?.();
      ticket.end();
    }
  }

  /**
   * `store` for a prompt that starts at once: a stop, or a request that went away, while its files
   * are stored refuses it with a fixed reason (`refusedByStop`) a client can show, rather than the
   * signal's raw reason, which it could not tell from a server failure. A queued line is not
   * stored this way: a stop keeps it.
   */
  async storeOrRefuse(params: StoreParams & { signal: AbortSignal }): Promise<StoredAttachment[]> {
    try {
      return await this.store(params);
    } catch (caughtError) {
      if (params.signal.aborted && caughtError === params.signal.reason) {
        throw refusedByStop(caughtError);
      }

      throw caughtError;
    }
  }

  /** Deletes `refs` unless a message holds them; a file that cannot be deleted goes to the app. */
  async discard(params: {
    id: ConversationId;
    live: LiveConversation;
    refs: readonly AttachmentRef[];
  }): Promise<void> {
    const { id, live, refs } = params;

    for (const error of await discardFiles({ live, refs })) this.#onFailure?.({ id, error });
  }
}
