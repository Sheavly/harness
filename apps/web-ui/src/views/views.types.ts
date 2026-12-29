import type { ReactNode, RefObject, UIEvent } from 'react';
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
};

/** What the layout of the conversation is given, inside the runtime's provider. */
export type ChatLayoutProps = {
  header: ReactNode | undefined;
  composer: ReactNode | undefined;
  leftOut: number | undefined;
  onDismiss: ((key: string) => void) | undefined;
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
