import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { SessionStatus } from '../conversation/conversation.types.js';
import type { StoredConversation } from '@sheavly/protocol/store/store.types';
import type { WebClient } from '../ports/ports.types.js';

/** Where the page is, kept in the address fragment so a reload comes back to the same place. */
export type Route =
  | { kind: 'list' }
  | { kind: 'conversation'; id: ConversationId }
  | { kind: 'stored'; id: ConversationId };

/** What the page's screens are given: the client, and how to go to another place. */
export type ScreenProps = { client: WebClient; go: (route: Route) => void };

/** One line of the list: a kept conversation, and whether it runs now. */
export type ListedLine = {
  id: ConversationId;
  title: string;
  running: boolean;
  /** A prompt runs now (only a running conversation has one). */
  working: boolean;
  /** Absent for a conversation that is running and not stored yet. */
  stored: StoredConversation | undefined;
  startedAt: number;
};

/** What loading the list came to. */
export type ListState =
  | { kind: 'loading' }
  | { kind: 'failed' }
  | { kind: 'ready'; conversations: readonly ListedLine[] };

/** What the prompt box is given: the session's status, and what to do with a prompt and with Stop. */
export type PromptBoxProps = {
  status: SessionStatus;
  /** Sends the text; resolves whether the server took it, so the box keeps the text when not. */
  onSend: (text: string) => Promise<boolean>;
  onStop: () => void;
};

/** What the header of a conversation is given. */
export type ConversationHeaderProps = {
  /** The conversation's title as the server named it; none until it has been read. */
  title: string | undefined;
  status: SessionStatus;
  onBack: () => void;
  onClose: () => void;
  onReconnect: () => void;
};
