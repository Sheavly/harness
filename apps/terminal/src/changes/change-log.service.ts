import type { FileChange } from '@sheavly/coding/files/files.types';
import { countChanges } from '../diff/diff.utils.js';
import { MAX_KEPT_CHANGE_TEXT_CHARS } from './changes.constants.js';
import type { FileEdit } from './changes.types.js';
import { hasText, textChars, withoutText } from './edit.utils.js';

/**
 * Every file change a chat made, in order and numbered from 1, so the screen can show them
 * collapsed as they happen and in full when asked. It keeps what the terminal has seen: the
 * changes of a conversation reopened with `--resume` start from the ones made after it opened.
 *
 * Every edit keeps its number, path and counts for the whole session. The files' text is kept as
 * it was sent, up to a budget of characters over `before` and `after` together: past it the oldest
 * edits lose their text first (they become dropped edits, shown as a summary with a note that the
 * text is no longer kept). The newest edit always keeps its text, even when it alone is over the
 * budget: the budget bounds the history, not one edit.
 */
export class ChangeLog {
  readonly #edits: FileEdit[] = [];
  readonly #maxKeptChars: number;
  /** The characters of text the edits from `#oldestWithText` on hold. */
  #keptChars = 0;
  /** Index of the oldest edit that still has its text; every edit before it was dropped. */
  #oldestWithText = 0;

  constructor(params: { maxKeptChars?: number } = {}) {
    this.#maxKeptChars = params.maxKeptChars ?? MAX_KEPT_CHANGE_TEXT_CHARS;
  }

  /** The changes kept so far, oldest first. */
  get edits(): readonly FileEdit[] {
    return this.#edits;
  }

  /**
   * Keeps `change` as the next numbered edit, and returns it. A change to an existing file that
   * changed no line is not kept (`undefined`); a file created or deleted always is, even an empty
   * one. Keeping it may drop the text of older edits to stay within the budget; the returned edit
   * is the one as kept now, with its text.
   */
  keep(change: FileChange): FileEdit | undefined {
    const { path, before, after } = change;
    const counts = countChanges({ before, after });
    const kept = before === null || after === null || counts.added > 0 || counts.removed > 0;

    if (!kept) return undefined;

    // The counts are taken above, before any text is dropped.
    const edit = { number: this.#edits.length + 1, path, before, after, ...counts };

    this.#edits.push(edit);
    this.#keptChars += textChars(edit);
    this.#dropOldestTextOverBudget();

    return edit;
  }

  /** Never drops the newest edit's text, so the loop stops at the last edit. */
  #dropOldestTextOverBudget(): void {
    const newest = this.#edits.length - 1;

    while (this.#keptChars > this.#maxKeptChars && this.#oldestWithText < newest) {
      const edit = this.#edits[this.#oldestWithText];

      if (edit !== undefined && hasText(edit)) {
        this.#keptChars -= textChars(edit);
        this.#edits[this.#oldestWithText] = withoutText(edit);
      }

      this.#oldestWithText += 1;
    }
  }
}
