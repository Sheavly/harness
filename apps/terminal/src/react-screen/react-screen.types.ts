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

/** What the working indicator draws: the status, in the theme's colours. */
export type ActivityProps = StatusInfo & { colors: Theme; reducedMotion?: boolean };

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
};
