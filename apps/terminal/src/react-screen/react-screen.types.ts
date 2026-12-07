import type { Terminal } from '@earendil-works/pi-tui';
import type { Palette, Theme } from '../theme/theme.types.js';
import type { EditorOptions } from '../tui/chat-view.types.js';
import type { StatusInfo } from '../tui/tui.types.js';

export type TranscriptLine = { id: number; text: string };

/**
 * What a `ReactView` is made of: the terminal, the first status and how it draws, and either an
 * editor's options or `readOnly`, a view with no editor, no prompt for the user and no input of its
 * own: a screen that shows a conversation and takes no line.
 */
export type ReactViewParams = {
  terminal: Terminal;
  status: StatusInfo;
  stdout?: NodeJS.WritableStream;
  reducedMotion?: boolean;
} & ((EditorOptions & { readOnly?: false }) | { readOnly: true; palette?: Palette });

/**
 * What the working indicator draws: the status, in the theme's colours, within `columns` (what
 * does not fit is dropped, not cut).
 */
export type ActivityProps = StatusInfo & {
  colors: Theme;
  columns: number;
  reducedMotion?: boolean;
  /** `NO_COLOR`: draw no colour at all, the text markers stay. */
  noColor?: boolean;
};

export type EditorFrame = {
  lines: string[];
  cursor: { x: number; y: number } | undefined;
};

export type ReactScreenProps = {
  history: TranscriptLine[];
  live: string;
  approval: string;
  queue: string;
  status: StatusInfo;
  /** The colours the working indicator takes. */
  colors: Theme;
  reducedMotion?: boolean;
  /** `NO_COLOR` is set: the footer draws no colour either (the rows are stripped by the view). */
  noColor?: boolean;
  editor: EditorFrame;
  columns: number;
  rows: number;
};

export type LiveLayout = {
  /** The unfinished reply, drawn above the status line so a committed block prints where it was. */
  tail: string[];
  /** The rows under the status line: queue, approval and editor. */
  lines: string[];
  cursor: { x: number; y: number } | undefined;
  approvalFits: boolean;
  /**
   * Set when the approval does not fit and the screen has no row under the status line to say so
   * (two rows or fewer): the one row the status line gives way to, so Enter is never refused
   * without a word.
   */
  statusNotice: string | undefined;
};
