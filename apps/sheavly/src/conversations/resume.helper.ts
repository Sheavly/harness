import { requireWords, splitArgs } from './args.utils.js';
import type { ActionParams } from './conversations.types.js';
import { selectServer } from './select-server.helper.js';
import { findStored } from './stored.helper.js';

/**
 * `resume <id>`: runs the chat on the conversation, the way `sheavly chat --resume <full id>`
 * does and through the same entry (`runChat`, with the server this command found, or none when
 * `BACKEND_URL` names it, so the terminal connects to that). The chat
 * attaches to a conversation that is running and reopens a stored one; a chat that cannot run is
 * handed to `reportFailure`, which ends it as `sheavly chat` ends.
 */
export async function resumeConversation(params: ActionParams): Promise<void> {
  const { args, env, deps } = params;
  const { words } = splitArgs({ action: 'resume', args, flags: [] });

  requireWords({ action: 'resume', words, count: 1, what: 'one id' });

  const [input = ''] = words;
  const { server, fromEnvironment } = await selectServer({ env, findServer: deps.findServer });
  const conversation = await findStored({ server, input });

  try {
    // With BACKEND_URL set no server is passed: the chat prefers one it is given, and connects
    // to the one the variable names itself, as `sheavly chat` does.
    await deps.runChat({
      args: ['--resume', conversation.id],
      env,
      ...(!fromEnvironment && { server }),
    });
  } catch (caughtError) {
    deps.reportFailure(caughtError);
  }
}
