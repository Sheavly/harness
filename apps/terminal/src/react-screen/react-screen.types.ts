import type { Terminal } from '@earendil-works/pi-tui';
import type { Palette, Theme } from '../theme/theme.types.js';
import type { ChatView, EditorOptions } from '../tui/chat-view.types.js';
import type { StatusInfo, StatusViews } from '../tui/tui.types.js';
import type { drawViews } from './draw-views.helper.js';

export type TranscriptLine = { id: number; text: string };

/** How views are drawn into rows; a test passes its own to count the draws or make one fail. */
export type DrawViews = typeof drawViews;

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
  /** The segments of the status views, after the harness's own. */
  views?: StatusViews;
};

export type EditorFrame = {
  lines: string[];
  cursor: { x: number; y: number } | undefined;
};

/**
 * The rows of the live views for a screen of this size, drawn through the catalogue. It draws with
 * Ink, so the view asks it when it builds a frame and never while a component renders.
 */
export type ViewsRender = (screen: { columns: number; rows: number }) => string[];

/**
 * Where a `ReactView` gets the live views' rows and the status line's view segments. `fit` is
 * called when the view is about to draw, before it builds the frame, and may change what `rows` and
 * `status` answer; they must change nothing else and are asked for every frame, so they answer
 * from what is already made. The classic screen calls `fit` inside the render it is asked for,
 * which is safe because a change only asks the screen to draw again (`redraw`), and that request
 * is deferred and merged into one draw.
 */
export type ViewsSource = {
  rows: ViewsRender;
  status: (screen: { columns: number }) => StatusViews;
  fit: (screen: { columns: number }) => void;
};

/** A chat view that draws a `ViewsSource` and is told to redraw when the views change. */
export type ViewsHost = Pick<ChatView, 'columns' | 'plain' | 'palette' | 'requestRender'> & {
  /** Sets where the live views' rows come from, asked at each draw; none draws no views. */
  setViews: (source: ViewsSource | undefined) => void;
};

export type ReactScreenProps = {
  history: TranscriptLine[];
  /** The live views' rows, drawn above the status line after the queue and before the reply's tail. */
  views?: string[];
  /** The status views' segments for the status line. */
  viewStatus?: StatusViews;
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
  /** The live views' rows, between the tail and the status line: what the rows left after the queue allow. */
  views: string[];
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
