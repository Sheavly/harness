import type {
  ApprovalId,
  ApprovalOption,
  ApprovalResponse,
} from '@sheavly/protocol/approval/approval.types';
import type { PermissionMode } from '@sheavly/protocol/permission/permission.types';
import type { ModelEffort } from '@sheavly/protocol/model/model.types';
import type { Leave, PendingWork } from '../chat/chat.types.js';
import type { RunningTool } from '../render/render.types.js';
import type { SafeText } from '../render/terminal-text.types.js';
import type { ContextFill, UsageFigures } from '@sheavly/protocol/usage/usage.types';

/** One thing the user can answer an approval with, as the prompt lists it. */
export type ApprovalChoice = { option: ApprovalOption; label: string; hint: string };

/** An answer to send: which approval, and the decision. */
export type ApprovalAnswer = { id: ApprovalId; response: ApprovalResponse };

/** Where the prompt is: choosing among the options, or typing what to tell the model instead. */
export type ApprovalPhase = 'choose' | 'message';

/** What confirming a choice led to. */
export type ApprovalOutcome =
  { kind: 'answer'; answer: ApprovalAnswer } | { kind: 'needs_message' } | { kind: 'none' };

/** What a running screen chat gives back: wait for it to end, and end it. */
export type ScreenChat = {
  /**
   * Resolves with how the user left: `close` for `/close`, `detach` for `/exit`, `/quit`, Ctrl+D
   * and Ctrl+C pressed again.
   */
  finished: Promise<Leave>;
  /**
   * Ends the screen's own subscriptions and leaves the terminal as it was. It touches nothing on
   * the backend: the run, the tasks and the lines waiting go on.
   */
  stop: () => void;
  /** The work that goes on if the user detaches now: the run going and the lines waiting. */
  pending: () => PendingWork;
};

/** What a piece of the status line is drawn in; a screen maps each to its theme's colour. */
export type StatusTone = 'success' | 'warning' | 'secondary' | 'danger' | 'plain';

/** A run of text in one tone: the unit a screen draws. */
export type StatusPart = { text: string; tone: StatusTone };

/**
 * One item of the status line: whole or not shown, with how much it matters (`STATUS_PRIORITY`).
 * A `must` item may list `shorter` forms, longest first, that it shrinks to when nothing else fits.
 * A view's item has `cut`, its text made for at most that many cells (see `ViewStatusSegment`).
 */
export type StatusSegment = {
  priority: number;
  parts: StatusPart[];
  shorter?: StatusPart[][];
  cut?: (cells: number) => SafeText | undefined;
};

/** A run of a view's text in the status line: escaped (`SafeText`) and always in the tone of a note. */
export type ViewStatusPart = { text: SafeText; tone: 'secondary' };

/**
 * One item of the status line made from a view: its text is `SafeText`, so a raw string cannot
 * become one without the compiler objecting. It is a `StatusSegment` in every other way. When it
 * does not fit whole the line asks `cut` for its text at the room left: the attribution whole and
 * the rest cut with `…`, or none when too little would stay.
 */
export type ViewStatusSegment = {
  priority: number;
  parts: ViewStatusPart[];
  cut: (cells: number) => SafeText | undefined;
};

/** The text of a view's segment and how to make it for fewer cells. */
export type ViewSegmentText = { text: SafeText; cut: ViewStatusSegment['cut'] };

/**
 * The segments the views an extension puts add to the status line (escaped, one line each, in the
 * tone of a note): the `flash` of a notification and `status`, after the harness's own, the flash
 * first. The flash is empty or one segment.
 */
export type StatusViews = { flash: ViewStatusSegment[]; status: ViewStatusSegment[] };

/** The segments a status line shows and what ends it: `marker` is empty when nothing was left out. */
export type FittedStatus = { segments: StatusSegment[]; marker: string };

/** What the line shows while a prompt runs: how long, and the tools running at `at`. */
export type StatusWork = { elapsedSeconds: number; at: number };

/** What the line under the conversation says. */
export type StatusInfo = {
  /**
   * `waiting` is for the user's approval; `awaiting_tasks` is the run held open for the
   * `awaitedTasks` tasks the agent grouped, with no spinner; `ended` is an agent that ended for
   * good, which only a view that follows one sub-agent shows.
   */
  state: 'ready' | 'working' | 'waiting' | 'awaiting_tasks' | 'ended';
  /** Grouped tasks the held run still waits on; only read in `awaiting_tasks`. */
  awaitedTasks?: number;
  /** Lines waiting in the backend's queue; none when absent. */
  queued?: number;
  model: string;
  modelEffort?: ModelEffort;
  /** The permission mode of the conversation, or `read-only` for a view that cannot act on it. */
  mode: PermissionMode | 'read-only';
  /**
   * The branch of the folder the agents work in, once they chose one: shown once here so paths
   * need not repeat the worktree. A detached HEAD shows as its own label.
   */
  workingBranch?: string | undefined;
  /** Background commands still running. */
  tasks: number;
  /** Background sub-agents still running; none when absent. */
  agents?: number;
  /** Background services still running; none when absent. */
  services?: number;
  /** Tool calls the prompt waits on now, which a screen that can animate shows with their time. */
  tools?: readonly RunningTool[];
  /** The model signalled reasoning; only shown while working, never claimed without a signal. */
  thinking?: boolean;
  /** The figures of every model call, as the backend counts them. */
  usage?: UsageFigures;
  /** How full the main agent's context is; none before its first call. */
  context?: ContextFill | undefined;
};
