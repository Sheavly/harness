import type { AnswerOf } from '@sheavly/client/client/client.types';
import type { ChatServer, RunChat } from '../chat/chat.types.js';
import type { Streams } from '../command/command.types.js';
import type { CONVERSATION_ACTIONS } from './conversations.constants.js';
import type { MigrationDeps } from './migrate.types.js';

export type ConversationAction = (typeof CONVERSATION_ACTIONS)[number];

/** One conversation of the server's stored listing, as the client parses it. */
export type ListedConversation = AnswerOf<'queryStoredConversations'>['conversations'][number];

/** `running`: live on the server. `stored`: kept on disk, whether it ended or was interrupted. */
export type ConversationState = 'running' | 'stored';

/**
 * One conversation as `list --json` prints it. Times are milliseconds since the epoch, as the
 * server keeps them; `title` is whole and raw (JSON escapes its control characters).
 */
export type ConversationRow = {
  id: ListedConversation['id'];
  title: string;
  state: ConversationState;
  workspace: string;
  profile: string;
  startedAt: number;
  updatedAt: number;
};

/** What `createConversationsCommand` is given of the process, so a test supplies its own. */
export type ConversationsDeps = {
  /** The running server, verified: throws the finder's own message when there is none. */
  findServer: (env: NodeJS.ProcessEnv) => Promise<ChatServer>;
  runChat: RunChat;
  /** How a chat that could not run ends the process: the terminal's own messages and codes. */
  reportFailure: (caughtError: unknown) => void;
  /** Whether a person can be asked, and how to ask them a yes or no question. */
  interactive: boolean;
  confirm: (question: string) => Promise<boolean>;
  streams: Streams;
  /** The clock, timer and Ctrl+C of the process, which `migrate` shows its progress with. */
  migration: MigrationDeps;
};

/** The server a subcommand works on, and whether `BACKEND_URL` named it. */
export type SelectedServer = { server: ChatServer; fromEnvironment: boolean };

/**
 * What one subcommand is given: its arguments after its name, and the process's things. It checks
 * its arguments first and only then asks `deps.findServer` for the server.
 */
export type ActionParams = {
  args: readonly string[];
  env: NodeJS.ProcessEnv;
  deps: ConversationsDeps;
};
