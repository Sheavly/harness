import type { ItemId } from '@sheavly/protocol/item/item.types';
import type { CallId, MessageId } from '@sheavly/protocol/message/message.types';
import type { NodeId } from '@sheavly/protocol/node/node.types';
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

/** What a tool call slot knows of its call before the item that completes it. */
export type ToolHeader = RunningToolCall & { callId?: CallId };

/** What is drawn of one thing in the transcript, by kind, and where it stands in the write order. */
export type Slot = {
  order: number;
  at: number;
  /** The key of the view drawn for it now; none while it is not drawn (left out, or not yet). */
  viewKey: string | undefined;
  /** The node of a tool call, found in the tree; the output of a command is bound to it. */
  node: NodeId | undefined;
} & (
  | { kind: 'message'; id: ItemId; text: string; item: MessageItem | undefined }
  | { kind: 'tool'; header: ToolHeader; item: CompletedToolCall | undefined }
  | { kind: 'prompt'; messageId: MessageId; text: string }
  | { kind: 'notice'; notice: NoticeKind; about: string }
);

/** What the projector tells the session when it changes: the main agent runs, and how many items are out. */
export type TranscriptSummary = { busy: boolean; leftOut: number };

/**
 * How the projector schedules its one flush: `run` is called later, once. The page lets a timer do
 * it; a test calls it by hand, so what was drawn and when is not a matter of waiting.
 */
export type Scheduler = (run: () => void) => void;
