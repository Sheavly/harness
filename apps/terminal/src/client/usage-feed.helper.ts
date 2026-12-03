import type { createClient } from '@sheavly/client/client/client.helper';
import { watchUsage } from '@sheavly/client/usage/watch-usage.helper';
import type { NodeId } from '@sheavly/protocol/node/node.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { ContextFill, UsageView } from '@sheavly/protocol/usage/usage.types';
import { NoMainAgentError } from '../errors/transcript.errors.js';
import type { MainUsage } from './client.types.js';
import { mainAgentOf, mainLineageOf } from '../transcript/transcript.utils.js';

/**
 * How full the main agent's context was at its last call that counts: its own record's, or, for a
 * reopened conversation whose new main agent has not made a call yet, the last one of the main
 * agents before it (`lineage`, oldest first), which is what the history it goes on from filled.
 * A main agent with no call yet may hold the window its first call will run against (and no
 * measurement): that window is the one shown, beside the earlier measurement when there is one.
 * None when there is neither.
 */
function lastContextOf(params: {
  nodes: UsageView['nodes'];
  lineage: readonly NodeId[];
}): ContextFill | undefined {
  const { nodes, lineage } = params;
  const current = nodes.find(({ node }) => node === lineage.at(-1));

  for (const id of lineage.toReversed()) {
    const record = nodes.find(({ node }) => node === id);

    if (record?.context === undefined || record.calls === 0) continue;

    const window = current?.calls === 0 ? current.context?.window : undefined;

    return window === undefined ? record.context : { ...record.context, window };
  }

  return current?.context;
}

/**
 * Follows conversation `id`'s usage as a status line shows it: the whole conversation's figures,
 * and how full the main agent's context is. The main agent is found once, in the tree as it stands
 * (`getTree`); a sub-agent's context never stands in for it, and a reopened conversation shows the
 * last measurement of its earlier main agents until the new one makes a call (each reopen makes a
 * new node, with no record yet). The backend counts the usage and each `onChange` replaces what the
 * last one said.
 *
 * Throws `NoMainAgentError` for a tree without a main agent. Resolves once the backend has accepted
 * the connection; `ended` resolves when `signal` aborts and rejects as the client's `watchUsage`
 * does (a usage channel that failed, a refusal, and what `onChange` throws). Aborting `signal` also
 * ends the read of the tree.
 */
export async function watchMainUsage(params: {
  client: ReturnType<typeof createClient>;
  id: ConversationId;
  onChange: (usage: MainUsage) => void;
  signal: AbortSignal;
}): Promise<{ ended: Promise<void> }> {
  const { client, id, onChange, signal } = params;
  const tree = await client.call('getTree', { id, signal });

  if (mainAgentOf(tree) === undefined) throw new NoMainAgentError();

  const lineage = mainLineageOf(tree);
  const watch = await watchUsage({
    client,
    id,
    signal,
    onChange: ({ total, nodes }) => onChange({ total, context: lastContextOf({ nodes, lineage }) }),
  });

  return { ended: watch.ended };
}
