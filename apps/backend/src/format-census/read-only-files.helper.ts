import type { ConversationFiles } from '@sheavly/core/store/format.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { conversationFilesOf } from '@sheavly/storage/conversation-format/conversation-files.helper';
import { CensusWriteRefusedError } from './format-census.errors.js';
import type { ReadOnlyConversationStore } from './read-only-store.service.js';

/** A write method of `ConversationFiles` as the census has it: it throws `CensusWriteRefusedError`. */
function refusedWrite(what: string) {
  return async (): Promise<never> => {
    throw new CensusWriteRefusedError(what);
  };
}

/**
 * The files of conversation `id` in `folder` as a step's `applies` and `satisfied` reach them (the
 * storage layer's own `ConversationFiles`, so a check reads exactly what it reads in the chain),
 * with every method that writes replaced by one that throws: the replacement of a log or a
 * document, the rewrite of a history, a new channel. Its store is the read-only view, so the
 * channel and migration handles cannot write either.
 */
export function readOnlyFilesOf(params: {
  id: ConversationId;
  folder: string;
  store: ReadOnlyConversationStore;
}): ConversationFiles {
  const files = conversationFilesOf(params);

  return {
    ...files,
    replaceJsonLines: refusedWrite('replaceJsonLines'),
    rewriteTextLines: refusedWrite('rewriteTextLines'),
    replaceJsonDocument: refusedWrite('replaceJsonDocument'),
    createChannels: refusedWrite('createChannels'),
    addChannel: refusedWrite('addChannel'),
  };
}
