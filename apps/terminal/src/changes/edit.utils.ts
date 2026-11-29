import { countChanges } from '../diff/diff.utils.js';
import type { DroppedEdit, FileEdit, FileTotal, KeptEdit } from './changes.types.js';

/** Whether `edit` still has the text its diff is drawn from. */
export function hasText(edit: FileEdit): edit is KeptEdit {
  return 'before' in edit;
}

/** How many characters of file text `edit` holds; `null` text counts as none. */
export function textChars(edit: FileEdit): number {
  if (!hasText(edit)) return 0;

  return (edit.before?.length ?? 0) + (edit.after?.length ?? 0);
}

/** `edit` without its text, keeping its summary and whether it created or deleted the file. */
export function withoutText(edit: KeptEdit): DroppedEdit {
  const { number, path, added, removed } = edit;

  return {
    number,
    path,
    added,
    removed,
    text: 'dropped',
    created: edit.before === null,
    deleted: edit.after === null,
  };
}

/**
 * What all of a file's edits came to: from before the first to after the last. `undefined` when
 * either of those two edits lost its text; the ones between do not matter.
 */
export function netText(
  file: FileTotal,
): { before: string | null; after: string | null } | undefined {
  const first = file.edits[0];
  const last = file.edits.at(-1);

  if (first === undefined || last === undefined) return undefined;

  if (!hasText(first) || !hasText(last)) return undefined;

  return { before: first.before, after: last.after };
}

/**
 * The lines a file's edits added and removed in all: the net change while its text is there,
 * otherwise the sum over its edits, which counts a line changed twice twice.
 */
export function fileCounts(file: FileTotal): { added: number; removed: number } {
  const net = netText(file);

  if (net !== undefined) return countChanges(net);

  return {
    added: file.edits.reduce((sum, { added }) => sum + added, 0),
    removed: file.edits.reduce((sum, { removed }) => sum + removed, 0),
  };
}

/** Whether `edit` created the file, which a dropped edit remembers without its text. */
export function createdFile(edit: FileEdit): boolean {
  return hasText(edit) ? edit.before === null : edit.created;
}

/** Whether `edit` deleted the file, which a dropped edit remembers without its text. */
export function deletedFile(edit: FileEdit): boolean {
  return hasText(edit) ? edit.after === null : edit.deleted;
}
