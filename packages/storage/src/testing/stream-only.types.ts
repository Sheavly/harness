import type { ConversationId } from '@sheavly/protocol/server/server.types';

/** Test-only: a workspace's folder holding one conversation as the releases before channels stored it. */
export type PlacedStreamOnly = {
  id: ConversationId;
  /** The workspace's folder, as `FileConversationStore` and `openConversationStore` take it. */
  workspace: string;
  /** The folder the conversations are kept in, as the runner takes it. */
  conversations: string;
  /** The conversation's own folder. */
  folder: string;
};
