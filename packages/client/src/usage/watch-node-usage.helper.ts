import type { NodeId } from '@sheavly/protocol/node/node.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { NodeUsage } from '@sheavly/protocol/usage/usage.types';
import type { createClient } from '../client/client.helper.js';
import { isEqualJson } from './json-equal.utils.js';
import { watchUsage } from './watch-usage.helper.js';

/**
 * Follows what one node's model calls have used, in conversation `id`: `onChange` is told the
 * node's record each time it changes, and nothing for a change of another node's or of the total.
 * The record is the backend's as it stands (never added up here); it is `undefined` while the node
 * has none, and a node that has not called a model yet can still have one, with no calls: a main
 * agent holds the window its first call will run against. A node whose record the backend no longer
 * keeps (`evicted`) is told as `undefined` again.
 *
 * It follows the usage channel as `watchUsage` does, and resolves and ends as it does.
 */
export async function watchNodeUsage(params: {
  client: ReturnType<typeof createClient>;
  id: ConversationId;
  node: NodeId;
  onChange: (usage: NodeUsage | undefined) => void;
  signal: AbortSignal;
}): Promise<{ ended: Promise<void> }> {
  const { node, onChange, ...rest } = params;
  let told: NodeUsage | undefined;
  let any = false;

  const watch = await watchUsage({
    ...rest,
    onChange: ({ nodes }) => {
      const record = nodes.find((candidate) => candidate.node === node);

      // The first change is always told, so a reader learns a node has no record yet.
      if (any && isEqualJson({ left: record, right: told })) return;
      any = true;
      told = record;
      onChange(record);
    },
  });

  return { ended: watch.ended };
}
