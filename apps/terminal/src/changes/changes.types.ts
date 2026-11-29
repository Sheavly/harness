/** What every edit keeps for the whole session: small, so it is never dropped. */
type EditSummary = {
  number: number;
  /** Relative to the workspace root. */
  path: string;
  added: number;
  removed: number;
};

/**
 * One change a tool made to a file, with the text it was made from: `before` is `null` when it
 * created the file, and `after` is `null` when it deleted it.
 */
export type KeptEdit = EditSummary & {
  before: string | null;
  after: string | null;
};

/**
 * A change whose text was let go to stay within the memory budget: it keeps its summary and
 * whether it created or deleted the file, but no text to draw a diff from.
 */
export type DroppedEdit = EditSummary & {
  text: 'dropped';
  created: boolean;
  deleted: boolean;
};

/**
 * One change a tool made to a file, kept for the chat to show again: numbered in the order the
 * changes were made, with how many lines it added and removed. Tell the two apart with `hasText`.
 */
export type FileEdit = KeptEdit | DroppedEdit;

/**
 * Turns a path relative to the workspace root into the text that shows it: the path itself, as a
 * link to the file when the terminal can open one. The text has the path's width on screen.
 */
export type LinkFile = (path: string) => string;

/** All the edits of one file in the chat, oldest first: at least one. */
export type FileTotal = {
  path: string;
  edits: FileEdit[];
};
