import type { StoredAttachment } from '@sheavly/protocol/attachment/attachment.types';
import type { MessageId } from '@sheavly/protocol/message/message.types';
import type {
  PromptRefused,
  PromptStarted,
  QueueChanged,
} from '@sheavly/protocol/queue/queue.types';
import type { ConversationId, SendPromptRequest } from '@sheavly/protocol/server/server.types';
import type { LiveConversation } from './conversations.types.js';

/**
 * A change to a conversation's queued lines: one joined, one started, one refused, or all
 * replaced. Each carries the whole queue after the change, and the id a line was accepted with, so
 * a follower finds what became of it. In-process: the conversation puts it on the tree channel
 * (`publishQueueUpdate`), which is where a client reads it.
 */
export type QueueUpdate = QueueChanged | PromptStarted | PromptRefused;

/** How a conversation's storage is checked before a prompt: `Conversations` owns the keepers. */
export type StorageChecks = {
  /** Resolves once what the conversation has written so far (its index first) is stored. */
  settled: (id: ConversationId) => Promise<void>;
  /** Whether a write of conversation `id` has failed. */
  failed: (id: ConversationId) => boolean;
  /** Tries the failed writes again. */
  recover: (id: ConversationId) => Promise<void>;
  /** Throws `storage_failed` when the conversation can no longer be kept. */
  assertHealthy: (id: ConversationId) => void;
};

/**
 * What a send is given; `onStarted` is told once the prompt runs, before its run's events.
 * `messageId` is the id the prompt was accepted with: the user message has it, and none is made
 * when it is given. `stored` are the prompt's attachments when they were stored already (a queued
 * line's, at enqueue): they are used as they are and `prompt.attachments` is not read again.
 */
export type SendParams = {
  id: ConversationId;
  live: LiveConversation;
  prompt: SendPromptRequest;
  stored?: readonly StoredAttachment[] | undefined;
  messageId?: MessageId | undefined;
  signal?: AbortSignal | undefined;
  /**
   * Stops the storing of the prompt's files only, never its run: a request that is answered at once
   * (`submit`) ends long before its run does.
   */
  ingestSignal?: AbortSignal | undefined;
  onStarted?: ((attachments: readonly StoredAttachment[]) => void) | undefined;
};
