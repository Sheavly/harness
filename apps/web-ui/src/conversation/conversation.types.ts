import type { ApprovalId } from '@sheavly/protocol/approval/approval.types';
import type { ItemId } from '@sheavly/protocol/item/item.types';
import type { CallId, MessageId } from '@sheavly/protocol/message/message.types';
import type { NodeId } from '@sheavly/protocol/node/node.types';
import type { TreeView } from '@sheavly/protocol/tree/tree.types';
import type {
  CompletedToolCall,
  MessageItem,
  PresentedView,
  RunningToolCall,
} from '@sheavly/ui-runtime/presenters/presenters.types';
import type { NOTICE_TEXT } from './conversation.constants.js';

/** A view the page presents, with where it goes in the conversation's write order and when. */
export type PresentedPlacement = { view: PresentedView; order: number; at: number };

/** Where the presented views go: the feed the runtime reads, or a test's recording of it. */
export type ViewSink = {
  place: (placed: PresentedPlacement) => void;
  withdraw: (params: { key: string; at: number }) => void;
};

/** The notices the page raises from the conversation's own entries, by kind. */
export type NoticeKind = keyof typeof NOTICE_TEXT;

/** Where a node of the tree is: running, idle, or how it ended. */
export type TreeNodeState = TreeView['nodes'][number]['state'];

/** The node a tool call started, and what it is doing now. */
export type CallNode = { id: NodeId; state: TreeNodeState };

/** What a tool call slot knows of its call before the item that completes it. */
export type ToolHeader = RunningToolCall & { callId?: CallId };

/** What is drawn of one thing in the transcript, by kind, and where it stands in the write order. */
export type TranscriptSlot = {
  order: number;
  at: number;
  /** The key of the view drawn for it now; none while it is not drawn (left out, or not yet). */
  viewKey: string | undefined;
  /** The node of a tool call, found in the tree; the output of a command is bound to it. */
  node: NodeId | undefined;
  /** What that node is doing now: a task's item says only what it was doing when it was written. */
  nodeState: TreeNodeState | undefined;
} & (
  | { kind: 'message'; id: ItemId; text: string; item: MessageItem | undefined }
  | { kind: 'tool'; header: ToolHeader; item: CompletedToolCall | undefined }
  | { kind: 'prompt'; messageId: MessageId; text: string }
  | { kind: 'notice'; notice: NoticeKind; about: string }
);

/** An approval that waits for an answer, and the key of the view the page made of it. */
export type WaitingApproval = { id: ApprovalId; key: string };

/** What the projector tells the session when it changes: the main agent runs, how many items are out, how many prompts wait. */
export type TranscriptSummary = {
  busy: boolean;
  leftOut: number;
  queued: number;
  /** The approvals that wait, drawn or not: the page can tell which the runtime had no room for. */
  approvals: readonly WaitingApproval[];
};

/**
 * How the projector schedules its one flush: `run` is called later, once. The page lets a timer do
 * it; a test calls it by hand, so what was drawn and when is not a matter of waiting.
 */
export type Scheduler = (run: () => void) => void;

/** Where a conversation stands for the page, in words that name no channel. */
export type SessionPhase = 'connecting' | 'live' | 'ended' | 'failed';

/** What the shell draws around the views, and nothing the views hold. */
export type SessionStatus = {
  phase: SessionPhase;
  /** The main agent runs a prompt now: the page offers Stop, and the prompt waits in the queue. */
  busy: boolean;
  /** How many of the oldest transcript items are not drawn, to stay within the runtime's bound. */
  leftOut: number;
  /** How many prompts wait in the conversation's queue behind the one that runs. */
  queued: number;
  /** The approvals that wait, drawn or not. */
  approvals: readonly WaitingApproval[];
  /** The views channel can no longer be followed: the extensions' views are not being updated. */
  viewsLost: boolean;
  /** What went wrong with the user's last request, in the page's own words; none when it went well. */
  problem: string | undefined;
};
