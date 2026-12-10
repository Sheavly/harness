import { isDeepStrictEqual } from 'node:util';
import { StoreError } from '@sheavly/core/errors/store.errors';
import type { ConversationFiles, FormatStep } from '@sheavly/core/store/format.types';
import { INDEX_EFFORT_NAME, INDEX_FILE_NAME, OLD_EFFORT_KEY } from './index-effort.constants.js';
import { currentIndexSchema, oldIndexSchema } from './index-effort-forms.validator.js';
import { isRecord, renamedEffort } from './index-effort-rewrite.utils.js';

/** What the index file holds, by the form it is in; `none` is no file, a damaged one or any other shape. */
type IndexForm =
  { form: 'old'; index: Record<string, unknown> } | { form: 'current' } | { form: 'none' };

/**
 * The step from version 3 to version 4: an index in the older shape (`mode`) is rewritten in
 * today's (`effort`). What the host's keeper did at the next save of the index, and the listing's
 * tolerant reader still does at read time, is done once, when the conversation is opened.
 *
 * THE FROZEN SHAPES. The step reads and checks with its own copies of the old and the current index
 * (`index-effort-forms.validator.ts`) and imports no live schema and no tolerant reader, so a later
 * change to the index cannot change what it does. The listing's peek is the one reader that still
 * sees the old form.
 *
 * WHAT IS KEPT. Only `mode` becomes `effort`, in the same place among the keys: every other key,
 * `updatedAt` and `title` above all, keeps its value, so the conversation keeps its place in the
 * listing. The file is replaced whole in one rename after the new file and then the folder are made durable, so a crash leaves the old
 * index or the new one. The step is `optional`: a failed write leaves the conversation at version 3,
 * opened as it is, since the old shape stays readable.
 *
 * A conversation with no readable index (none, damaged, or in a shape neither form is) does not
 * apply and is not satisfied: nothing is written, no version is stamped, and the store's own readers
 * judge the file as they do today. An index with both keys is already today's (the new key has
 * always won), so it is satisfied and left as it is.
 */
export class IndexEffortStep implements FormatStep {
  readonly name = INDEX_EFFORT_NAME;
  readonly from = 3;
  readonly to = 4;
  /** The old index stays fully readable (the listing's peek and the keeper read `mode`), so failing to write it loses no access. */
  readonly optional = true as const;

  async applies(files: ConversationFiles): Promise<boolean> {
    return (await indexFormOf(files)).form === 'old';
  }

  async satisfied(files: ConversationFiles): Promise<boolean> {
    return (await indexFormOf(files)).form === 'current';
  }

  /**
   * Rewrites the index, then reads it back and fails when it is not the old one with `mode`
   * renamed: the check that every other field is as it was.
   */
  async run(params: { files: ConversationFiles }): Promise<void> {
    const { files } = params;
    const found = await indexFormOf(files);

    // An index that went in between leaves nothing to write; `verify` then refuses the result.
    if (found.form !== 'old') return;

    const rewritten = renamedEffort(found.index);

    await files.replaceJsonDocument({ name: INDEX_FILE_NAME, value: rewritten });

    const written = await files.readJsonDocument(INDEX_FILE_NAME);

    if (written.state !== 'found' || !isDeepStrictEqual(written.value, rewritten)) {
      throw new StoreError({
        reason: 'failed',
        message: `The index of conversation ${files.id} is not what the step wrote: the replacement was made, and something wrote the file between the write and the read-back, so the step will be asked again`,
      });
    }
  }

  /** True when the index is in today's shape and no `mode` key is left. */
  async verify(files: ConversationFiles): Promise<boolean> {
    const document = await files.readJsonDocument(INDEX_FILE_NAME);

    return (
      document.state === 'found' &&
      currentIndexSchema.safeParse(document.value).success &&
      isRecord(document.value) &&
      !(OLD_EFFORT_KEY in document.value)
    );
  }
}

/** The form the conversation's index is in: one small file, read once. */
async function indexFormOf(files: ConversationFiles): Promise<IndexForm> {
  const document = await files.readJsonDocument(INDEX_FILE_NAME);

  if (document.state !== 'found') return { form: 'none' };

  const { value } = document;

  if (oldIndexSchema.safeParse(value).success && isRecord(value)) {
    return { form: 'old', index: value };
  }

  return currentIndexSchema.safeParse(value).success ? { form: 'current' } : { form: 'none' };
}
