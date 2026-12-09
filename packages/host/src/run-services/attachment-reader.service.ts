import { describeAttachment } from '@sheavly/core/attachment/describe.helper';
import { readAttachmentText } from '@sheavly/core/attachment/read-text.helper';
import type { AttachmentReader } from '@sheavly/extension/run-services/run-services.types';
import type { AttachmentAccess } from './run-services.types.js';
import type { ScopeGuard } from './scope-guard.service.js';

/**
 * `AttachmentReader` for one extension: every method needs `attachment:read`. It reads through
 * the conversation's own store, so a reference of another conversation is `not_found`, and it
 * gives text built by the core's presentation code or the store's record (`describe`), never
 * bytes or the store.
 */
export class AttachmentReaderScope implements AttachmentReader {
  readonly #guard: ScopeGuard<'attachments'>;
  readonly #access: AttachmentAccess;

  constructor(params: { guard: ScopeGuard<'attachments'>; access: AttachmentAccess }) {
    this.#guard = params.guard;
    this.#access = params.access;
    Object.freeze(this);
  }

  // Async, as the contract says every answer is a promise: a refusal is a rejection, never a throw.
  readText: AttachmentReader['readText'] = async (params) => {
    this.#guard.enter('readText');

    return await readAttachmentText({
      types: this.#access.types(),
      store: this.#access.store,
      attachment: params.attachment,
      offset: params.offset,
      length: params.length,
      signal: params.signal,
    });
  };

  describe: AttachmentReader['describe'] = async (params) => {
    this.#guard.enter('describe');

    return await describeAttachment({
      store: this.#access.store,
      attachment: params.attachment,
      signal: params.signal,
    });
  };

  takes: AttachmentReader['takes'] = (mediaType) => {
    this.#guard.enter('takes');

    return this.#access.types().find(mediaType) !== undefined;
  };
}
