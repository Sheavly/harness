import path from 'node:path';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import type { StoredConversation } from '@sheavly/protocol/store/store.types';
import { StorageFileError } from '../errors/storage.errors.js';
import { readJsonFile } from '../json-file/json-file.helper.js';
import { storedConversationIndexSchema } from '../legacy-effort/legacy-effort.validator.js';
import type { ListedFile } from '../listing/listing.types.js';
import { INDEX_FILE } from './conversation-store.constants.js';

/**
 * One folder of the conversations' listing: its index, nothing when it has none yet, or what is
 * wrong with it. `conversations` is the folder that holds them, `name` the folder's own name.
 */
export async function readListedConversation(params: {
  conversations: string;
  name: string;
}): Promise<ListedFile<StoredConversation>> {
  const folder = path.join(params.conversations, params.name);
  const id = conversationIdSchema.safeParse(params.name);

  if (!id.success) {
    return {
      problem: {
        file: folder,
        message:
          'its name is not a conversation id, a lowercase UUID. Nothing here is named by hand',
      },
    };
  }

  try {
    const stored = await readJsonFile({
      file: path.join(folder, INDEX_FILE),
      schema: storedConversationIndexSchema,
      holdsSecrets: true,
    });

    if (!stored) return undefined;

    return stored.id === id.data
      ? { item: stored }
      : {
          problem: {
            file: path.join(folder, INDEX_FILE),
            message: `it holds the conversation ${stored.id}, but its folder is named for ${id.data}: a copy or a rename by hand`,
          },
        };
  } catch (caughtError) {
    // Only an index that cannot be used is a problem to list; any other failure is not ours to hide.
    if (caughtError instanceof StorageFileError) {
      return { problem: { file: caughtError.file, message: caughtError.message } };
    }

    throw caughtError;
  }
}
