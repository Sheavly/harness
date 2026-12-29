import type { ReactNode, RefObject, UIEvent } from 'react';
import type { ApprovalId } from '@sheavly/protocol/approval/approval.types';
import type { WaitingApproval } from '../conversation/conversation.types.js';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { ResolvedView, ViewFeed } from '@sheavly/ui-runtime/runtime/runtime.types';
import type { WebClient } from '../ports/ports.types.js';

/**
 * What `ConversationViews` is given: the page's client and the conversation to show the views of.
 * A `feed` of its own replaces the views channel's (the conversation page gives the one that adds
 * the harness's own items). `header` and `composer` are the page's own controls, drawn above the
 * views and below them; `leftOut` counts transcript items older than the window, and `onDismiss`
 * is told the key of a notification the user dismissed.
 */
export type ConversationViewsProps = {
  client: WebClient;
  id: ConversationId;
  feed?: ViewFeed;
  header?: ReactNode;
  composer?: ReactNode;
  leftOut?: number;
  onDismiss?: (key: string) => void;
  approvals?: ApprovalsAccess;
};

/**
 * The approvals of the conversation as the layout needs them: those that wait (drawn or not), why
 * they cannot be answered now when they cannot, and how to skip those the runtime had no room
 * to draw.
 */
export type ApprovalsAccess = {
  waiting: readonly WaitingApproval[];
  lockedReason: string | undefined;
  onSkip: (ids: readonly ApprovalId[]) => void;
};

/** What the approval dock is given: the views drawn, and what it cannot draw or answer. */
export type ApprovalDockProps = ViewListProps & {
  hidden: readonly WaitingApproval[];
  lockedReason: string | undefined;
  onSkip: (ids: readonly ApprovalId[]) => void;
};

/** What the layout of the conversation is given, inside the runtime's provider. */
export type ChatLayoutProps = {
  header: ReactNode | undefined;
  composer: ReactNode | undefined;
  leftOut: number | undefined;
  onDismiss: ((key: string) => void) | undefined;
  approvals: ApprovalsAccess | undefined;
  lost: boolean;
};

/** The views one region of the layout draws. */
export type ViewListProps = { views: readonly ResolvedView[] };

/** What a transcript needs to keep its end in view as it grows, and to say when the reader left it. */
export type StickToBottom = {
  scroller: RefObject<HTMLDivElement | null>;
  content: RefObject<HTMLDivElement | null>;
  onScroll: (event: UIEvent<HTMLDivElement>) => void;
  /** The reader is at the end: what arrives is followed. */
  atEnd: boolean;
  /** Takes the reader to the end and follows again. */
  jumpToEnd: () => void;
};
