import { environmentConnection } from '../connection/connection.utils.js';
import type { ConversationsDeps, SelectedServer } from './conversations.types.js';

/**
 * Picks the server as `sheavly chat` does: the one `BACKEND_URL` and `BACKEND_TOKEN` name when
 * `BACKEND_URL` is set, else the one `findServer` finds. It never falls back to a found server
 * when the variables are set: a `BACKEND_URL` without a usable token throws a `ConnectionError`
 * (one line naming the variable, never a value), so a delete cannot reach a server other than
 * the one a chat would open.
 */
export async function selectServer(params: {
  env: NodeJS.ProcessEnv;
  findServer: ConversationsDeps['findServer'];
}): Promise<SelectedServer> {
  const { env, findServer } = params;
  const named = environmentConnection(env);

  if (named) return { server: named, fromEnvironment: true };

  return { server: await findServer(env), fromEnvironment: false };
}
