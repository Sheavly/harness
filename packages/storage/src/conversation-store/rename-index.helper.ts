import { StoreError } from '@sheavly/core/errors/store.errors';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { readJsonFile, writeJsonFile } from '../json-file/json-file.helper.js';
import { storedConversationIndexSchema } from '../legacy-effort/legacy-effort.validator.js';

/**
 * Replaces the title in the index at `file`, conversation `id`'s, with `title` as a person's
 * (`titleSource` `user`), and writes it back whole and atomically as every index write is. Every
 * other field, `updatedAt` included, stays as it was. Throws a `StoreError` `not_found` when
 * there is no index there, and a `StorageFileError` when it cannot be read or written.
 */
export async function renameIndexFile(params: {
  file: string;
  id: ConversationId;
  title: string;
}): Promise<void> {
  const { file, id, title } = params;
  const stored = await readJsonFile({
    file,
    schema: storedConversationIndexSchema,
    holdsSecrets: true,
  });

  if (!stored) {
    throw new StoreError({
      reason: 'not_found',
      message: `No stored conversation ${id}: it was deleted, or never kept`,
    });
  }

  await writeJsonFile({ file, value: { ...stored, title, titleSource: 'user' } });
}
