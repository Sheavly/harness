import { createClient } from '@sheavly/client/client/client.helper';
import { RefusedError } from '@sheavly/client/errors/client.errors';
import type { ChatServer } from '../chat/chat.types.js';
import { ConversationsError } from '../errors/cli.errors.js';
import { MESSAGE_TEXT_MAX } from './conversations.constants.js';
import type { ListedConversation } from './conversations.types.js';
import { escapeLine } from './escape-line.utils.js';
import { newestFirst } from './list-format.utils.js';
import { resolveConversation } from './resolve-id.utils.js';

/** A client for `server`, the one a subcommand asks everything of. */
export function clientFor(server: ChatServer) {
  return createClient(server);
}

/** The server's stored conversations of every folder and profile, newest activity first. */
export async function listStored(server: ChatServer): Promise<ListedConversation[]> {
  const { conversations } = await clientFor(server).call('queryStoredConversations', {
    body: {},
  });

  return newestFirst(conversations);
}

/** The stored conversation `input` names, as `resolveConversation` reads it. */
export async function findStored(params: {
  server: ChatServer;
  input: string;
}): Promise<ListedConversation> {
  const { server, input } = params;

  return resolveConversation({ input, conversations: await listStored(server) });
}

/**
 * Runs a call to the server and turns its refusal into a `ConversationsError` that says what the
 * server said (written escaped) and, for a code `hints` names, what to do about it. Anything else
 * that goes wrong passes through unchanged.
 */
export async function withServerWords(params: {
  run: () => Promise<void>;
  hints: Readonly<Record<string, string>>;
}): Promise<void> {
  const { run, hints } = params;

  try {
    await run();
  } catch (caughtError) {
    if (!(caughtError instanceof RefusedError)) throw caughtError;

    const said = escapeLine({ text: caughtError.message, max: MESSAGE_TEXT_MAX * 3 });
    const hint = caughtError.code === undefined ? undefined : hints[caughtError.code];

    throw new ConversationsError(hint ? `${said} — ${hint}` : said, { cause: caughtError });
  }
}
