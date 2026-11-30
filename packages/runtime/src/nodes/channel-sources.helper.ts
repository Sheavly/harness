import type { TaskRegistry } from '../tasks/tasks.service.js';
import type { NodeChannelWriter } from './node-channel-writer.service.js';
import type { NodeRegistry } from './node-registry.service.js';
import type { EventSource, ItemSource } from './nodes.types.js';

/**
 * Tells `writer` what the registries do from now on (`NodeChannelWriter.attach`): the agents they
 * hold already and each change of the node registry, the tasks' nodes, and, when given, the loop's
 * events (`events`) and items (`items`) of each session, by the channel of the node it is.
 */
export function followSources(params: {
  writer: NodeChannelWriter;
  nodes: NodeRegistry;
  tasks: TaskRegistry;
  events?: EventSource | undefined;
  items?: ItemSource | undefined;
}): void {
  const { writer, nodes, tasks, events, items } = params;

  // Parents before children: the registry lists nodes in the order they were made.
  for (const node of nodes.list()) writer.startAgent(node);

  nodes.tree.follow((entry) => {
    writer.followAgent(entry);
    writer.followExtensionNode(entry);

    // What an extension writes is on its node's own channel, never on the tree. The node's channel
    // already holds its `opened` entry when the tree announces it, so only what follows is heard.
    if (entry.type === 'opened' && entry.node.body) {
      nodes.channel(entry.node.id).follow((own) => {
        writer.followExtensionNode(own);
      }, 'now');
    }
  }, 'now');
  tasks.observe(({ update, nodeId }) => {
    const node = tasks.nodes.get(nodeId);

    if (!node) return;

    if (update.type === 'task_started') writer.openWork({ node, task: update.task });
    else writer.closeWork({ node, task: update.task });
  });
  events?.subscribeEntries((entry) => {
    const channel = events.nodeIdOf(entry.sessionId);

    if (channel !== undefined) writer.hearEvent({ channel, entry });
  });
  items?.subscribeItems(({ sessionId, messageId, event }) => {
    const channel = items.nodeIdOf(sessionId);

    if (channel !== undefined) writer.hearItem({ channel, event, messageId });
  });
}
