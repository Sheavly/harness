import type { ModelConnection } from '@sheavly/protocol/connection/connection.types';
import type { EntryEvent } from '@sheavly/protocol/event/event.types';
import type { Item, ItemId } from '@sheavly/protocol/item/item.types';
import type { CallId } from '@sheavly/protocol/message/message.types';
import type { NodeId } from '@sheavly/protocol/node/node.types';
import type { SessionId } from '@sheavly/protocol/session/session.types';
import type { TaskId } from '@sheavly/protocol/task/task.types';
import type { TreeView } from '@sheavly/protocol/tree/tree.types';
import type { FileEdit } from '../changes/changes.types.js';
import type { Failure } from '../failures/failures.types.js';
import type { DrawnStepPreview } from '../outputs/outputs.types.js';
import type { ChatItem } from '../transcript/transcript.types.js';

/** The loop events whose line depends on nothing but the event (see `noticeLine`). */
export type NoticeEvent = Extract<
  EntryEvent,
  {
    type:
      | 'message_received'
      | 'context_added'
      | 'model_input_changed'
      | 'summary_started'
      | 'summary_done'
      | 'summary_failed'
      | 'hook_failed'
      | 'turn_end';
  }
>;

/** A tool call that has started and not yet returned: what the working indicator shows live. */
export type RunningTool = {
  /** The call's id, or the item's own when its item has none: a key to tell the tools apart. */
  id: CallId | ItemId;
  /** The call's title as it is drawn (`toolTitle`): one line, already escaped; read it as it is. */
  description: string;
  /** When its start was seen, in epoch milliseconds. */
  startedAt: number;
};

/** A completed tool call item: the call, and its result, its task or what was left out. */
export type ToolItem = Extract<Item, { kind: 'tool_call' }>;

/**
 * What the drawing of items asks of the `Renderer`, which owns the output and the list of running
 * tools: the reply's text (already plain), a line the run did, a tool that started or ended, and
 * which collapsed line is newest.
 */
export type ItemSink = {
  reply: (text: string) => void;
  activity: (text: string) => void;
  startTool: (tool: RunningTool) => void;
  endTool: (id: RunningTool['id']) => void;
  latest: (expandable: Expandable) => void;
  /** The cards of the sub-agents that wait for the step that launched them. */
  cards: {
    /**
     * The step `callId` launched the background task `taskId`: the rows that stand for it and the
     * sub-agent it started, or `undefined` when it started none that is waiting for them.
     */
    launched: (params: { callId: CallId; taskId: TaskId }) => string | undefined;
    /** The step `callId` launched no task: the start card of a sub-agent it waited for, as it is. */
    release: (callId: CallId) => string;
  };
};

/** A sub-agent's card as the transcript feed tells it. */
export type AgentCard = Extract<ChatItem, { type: 'agent' }>;

/** What the latest collapsed line under a step stands for, which Ctrl+O expands. */
export type Expandable = 'change' | 'failure' | 'output';

/** What a finished tool call is drawn as, and which collapsed line (if any) is newly the latest. */
export type ToolResultLines = { lines: string[]; latest: Expandable | undefined };

/** Where a terminal front end's output goes (stdout, or stdout plus a log file). */
export type Write = (text: string) => void;

/**
 * Where the model's reply goes, apart from the rest of the run's output: a screen that draws
 * Markdown needs to know where the reply ends, since a block is only drawn once it is complete.
 * `end` says no more of this reply is coming.
 */
export type ReplySink = { write: Write; end: () => void };

/** What the last thing written was: the model's reply text, or anything else the run did. */
export type Section = 'reply' | 'activity';

/**
 * An extension's node as a row says it. Every text is third-party and already one escaped line
 * within its cap (`extensionNodeRow`), so a look adds styling and never escapes again; `status` and
 * `preview` are `''` when there is none. `state` is the node's, one of a fixed set.
 */
export type ExtensionNodeRow = {
  kind: string;
  title: string;
  state: TreeView['nodes'][number]['state'];
  status: string;
  preview: string;
};

/**
 * The sub-agent a line is about: its title and id, and the indent for how deep it is. `model` is
 * the name of the model it runs on (one escaped line), when the screen knows it.
 */
type SubAgent = {
  indent: string;
  title: string;
  id: SessionId | NodeId;
  model?: string | undefined;
};

/**
 * How a conversation's events read on screen. The `Renderer` decides what to show and in what
 * order; a look decides the words, symbols and colours. Every method returns the text to write,
 * `''` for nothing. `gap` separates one section from the one before it.
 */
export type Look = {
  /** What goes between two sections, so a reply and the tool lines don't run together. */
  gap: (params: { from: Section | undefined; to: Section; lineOpen: boolean }) => string;
  /**
   * Whether a step of a batch is written with its result, in call order, instead of when it
   * starts: the results of a batch come after all its starts, so a person would read each under
   * the wrong title. A log read by a script keeps the start order (false).
   */
  pairSteps: boolean;
  /**
   * Whether a step's output is drawn under its result (`output`). A log read by a script has no
   * such rows, and so keeps no output to expand.
   */
  previewsOutput: boolean;
  /**
   * Whether a command that exited non-zero or timed out is drawn as a failure (the error mark and
   * how it ended in words, and an entry in the failure log), from the outcome its result carries.
   * A log read by a script keeps its line as it was (false).
   */
  marksFailedCommands: boolean;
  toolStarted: (params: { description: string; command: string | undefined }) => string;
  parallel: (count: number) => string;
  toolResult: (params: { ok: boolean; label: string; detail: string; seconds: string }) => string;
  /**
   * An event the backend could not store for its size, so its content is not there to show: a tool
   * call's result says which tool (`tool`), another event only its type.
   */
  tooLarge: (params: { tool: string | undefined; eventType: string }) => string;
  /** A file change, under its result: a line standing for its diff, which a person expands. */
  fileChange: (edit: FileEdit) => string;
  /** A failed step's message that says more than its line, under its result, as `fileChange`. */
  failure: (failure: Failure) => string;
  /** A command's last lines or a search's first matches, under its result; `/output` shows the rest. */
  output: (preview: DrawnStepPreview) => string;
  taskRunning: (params: { label: string; id: TaskId }) => string;
  taskCompleted: (params: {
    ok: boolean;
    id: TaskId;
    status: string;
    exit: string;
    elapsed: string;
    command: string;
    output: string;
  }) => string;
  steer: (firstLine: string) => string;
  contextAdded: (params: { hook: string; chars: number }) => string;
  modelInputChanged: (params: {
    hook: string;
    added: number;
    removed: number;
    edited: number;
  }) => string;
  summaryStarted: () => string;
  summaryDone: (params: { tokensBefore: number; tokensAfter: number }) => string;
  /** `cancelled` is a summary stopped by the person, which needs no word of its own. */
  summaryFailed: (params: { error: string; cancelled: boolean }) => string;
  runFailed: (error: string) => string;
  hookFailed: (params: { hook: string; handler: string; error: string }) => string;
  storageFailed: (error: string) => string;
  /** The server restarted and gave up work (`restartText`: one line). */
  serverRestarted: (text: string) => string;
  /** A model call waiting for the network or retrying its provider, or through again (`restored`). */
  modelConnection: (connection: ModelConnection) => string;
  /** An extension's event as its plain-text fallback, one line; never chosen by the event's kind. */
  extensionEvent: (params: { extension: string; text: string }) => string;
  turnEnd: (params: {
    stopReason: Extract<EntryEvent, { type: 'turn_end' }>['stopReason'];
  }) => string;
  /** The run is held open on `await_tasks`, with this many grouped tasks still running. */
  awaitingTasks: (count: number) => string;
  done: (params: {
    reason: Extract<EntryEvent, { type: 'done' }>['reason'];
    events: number;
    reasoning: number;
  }) => string;
  subAgentStarted: (params: SubAgent & { depth: number; parent?: string; root?: string }) => string;
  subAgentStatus: (params: SubAgent & { status: string }) => string;
  subAgentEnded: (params: SubAgent & { state: string }) => string;
  /**
   * When a look has it, a sub-agent the main agent launched in the background is two rows in place
   * of four: `running` stands for its start and the step that launched it, `finished` for its end
   * and its task's. The log has none (it keeps every row), and neither is used for a sub-agent that
   * failed or was interrupted: those keep their own rows.
   */
  subAgentRows?: {
    running: (params: SubAgent & { taskId: TaskId }) => string;
    finished: (params: SubAgent & { taskId: TaskId; elapsed: string; output: string }) => string;
  };
  /** A node of a kind the terminal does not know, as a task row. */
  extensionNode: (row: ExtensionNodeRow) => string;
};
