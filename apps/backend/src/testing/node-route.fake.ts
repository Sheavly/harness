import { serverErrorSchema } from '@sheavly/protocol/server/server.validator';
import type { servedConversation } from './served-conversation.fake.js';

type Served = Awaited<ReturnType<typeof servedConversation>>;

/** Test-only: the main agent's node of the conversation. */
export function mainNodeOf(world: Served): string {
  const node = world.harness.sessions.nodeIdOf(world.harness.mainSession.id);

  if (!node) throw new Error('the main agent has no node');

  return node;
}

/** Test-only: `POST …/nodes/{node}/{command}` in-process, as a client sends it, with the token. */
export function postToNode(params: {
  world: Pick<Served, 'api' | 'id'>;
  node: string;
  command: 'cancel' | 'messages';
  body?: unknown;
}) {
  const { world, node, command, body } = params;

  return world.api.request(`/conversations/${world.id}/nodes/${node}/${command}`, {
    method: 'POST',
    ...(body !== undefined && { body }),
  });
}

/** Test-only: the status and error code a refused call answered. */
export async function refusalOf(response: Response) {
  return {
    status: response.status,
    code: serverErrorSchema.parse(await response.json()).error.code,
  };
}
