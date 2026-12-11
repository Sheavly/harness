import type { AttachedEntry, AttachedSource } from '@sheavly/client/attach/attach.types';
import type { NodeChannelEntry } from '@sheavly/client/nodes/nodes.types';
import { TREE_CHANNEL_NAME } from '@sheavly/protocol/node/node.constants';
import type { NodeId } from '@sheavly/protocol/node/node.types';
import type { LiveFrame } from '@sheavly/protocol/subscription/subscription.types';
import type { TreeChannelEntry, TreeView } from '@sheavly/protocol/tree/tree.types';
import type { ChatItem, ParentIndex, SubAgentCard } from './transcript.types.js';

type TreeNode = TreeView['nodes'][number];

/** An agent's node: the one kind that holds how its last run ended (`lastOutcome`). */
type AgentNode = Extract<TreeNode, { kind: 'agent' }>;

/**
 * Whether `node` is an agent. An extension's kind is `<extension>.<name>`, never a built-in name,
 * so the kind alone says it, though the type of the extension's node does not rule `agent` out.
 */
export const isAgent = (node: TreeNode): node is AgentNode => node.kind === 'agent';

/** A node of a kind an extension adds: the one kind that carries `text`. */
type ExtensionNode = Extract<TreeNode, { text: string }>;

const isExtensionNode = (node: TreeNode): node is ExtensionNode => 'text' in node;

/** The entry of the tree channel that carries a node. */
type TreeNodeEntry = Extract<
  TreeChannelEntry,
  { type: 'node_opened' | 'node_updated' | 'node_closed' }
>;

/**
 * The main agent of `tree`: the last agent with no parent that was not lost. A conversation that
 * was reopened holds its old main agent (`lost`) and the new one after it, and the registry lists
 * nodes in the order they were created; a tree with only a lost one has no main agent to follow.
 */
export function mainAgentOf(tree: TreeView): NodeId | undefined {
  return tree.nodes.findLast(
    (node) => node.kind === 'agent' && node.parent === undefined && node.state !== 'lost',
  )?.id;
}

/**
 * Every agent with no parent in `tree`, oldest first: the main agent and the ones a reopened
 * conversation had before it, which are one conversation's main agent over time (each reopen makes
 * a new node for it). The registry lists nodes in the order they were created.
 */
export function mainLineageOf(tree: TreeView): NodeId[] {
  return tree.nodes
    .filter((node) => node.kind === 'agent' && node.parent === undefined)
    .map(({ id }) => id);
}

/**
 * The item an entry of an agent's channel shows, or none: the agent opening, changing and closing
 * are what the tree tells, and a command's output is not an agent's.
 */
export function itemOfAgentEntry(entry: NodeChannelEntry): ChatItem | undefined {
  switch (entry.type) {
    case 'event':
      return {
        type: 'event',
        event: entry.event,
        ...(entry.messageId !== undefined && { messageId: entry.messageId }),
        ...(entry.lastSeq !== undefined && { lastSeq: entry.lastSeq }),
      };
    case 'event_omitted':
      return {
        type: 'event_omitted',
        eventType: entry.eventType,
        seq: entry.seq,
        size: entry.size,
        ...(entry.messageId !== undefined && { messageId: entry.messageId }),
        ...(entry.call !== undefined && { call: entry.call }),
      };
    case 'item':
      return {
        type: 'item_event',
        event: { type: 'item_completed', item: entry.item },
        ...(entry.messageId !== undefined && { messageId: entry.messageId }),
      };
    case 'run_started':
      return {
        type: 'run_started',
        cause: entry.cause,
        messageId: entry.messageId,
        ...(entry.text !== undefined && { text: entry.text }),
      };
    default:
      return undefined;
  }
}

/** Whether `entry` is of the tree channel, which `itemsOfTreeEntry` reads; the rest are an agent's. */
function isTreeEntry(entry: AttachedSource): entry is TreeChannelEntry {
  return entry.channel === TREE_CHANNEL_NAME;
}

/**
 * The items an entry of an attached conversation shows, as `watchTranscript` tells them for the
 * same entry: a tree entry through `itemsOfTreeEntry` with the trees around it, an agent's entry
 * through `itemOfAgentEntry`.
 */
export function itemsOfAttachedEntry(attached: AttachedEntry): ChatItem[] {
  const { entry, before, after } = attached;

  if (isTreeEntry(entry)) return itemsOfTreeEntry({ entry, before, after });

  const item = itemOfAgentEntry(entry);

  return item ? [item] : [];
}

/** The item a live frame of the main agent's channel shows: what an item says as it happens. */
export function itemOfLiveFrame(frame: LiveFrame): ChatItem {
  return { type: 'item_event', event: frame.event };
}

/**
 * The parent of every node of `tree`. Build it once for a tree state and pass it to every
 * `chainFrom` over that state, so a walk costs its depth and not the size of the tree.
 */
export function parentIndexOf(tree: TreeView): ParentIndex {
  return new Map(tree.nodes.map((node) => [node.id, node.parent]));
}

/**
 * The ids from `parent` up to the top of its parent chain, `parent` first. The walk stops after as
 * many nodes as the tree holds, so a chain in a circle (a hostile server's) ends. `parents` is the
 * tree's index when the caller has one for this state; without it one is built for this call.
 */
export function chainFrom(params: {
  parent: NodeId;
  tree: TreeView;
  parents?: ParentIndex;
}): NodeId[] {
  const { parent, tree, parents = parentIndexOf(tree) } = params;
  const parentOf = parents;
  const chain: NodeId[] = [];

  for (
    let next: NodeId | undefined = parent;
    next !== undefined && chain.length < tree.nodes.length;
    next = parentOf.get(next)
  ) {
    chain.push(next);
  }

  return chain;
}

/** The card of a sub-agent `node` (it has `parent`), placed by the parents in `tree`. */
function cardOf(params: {
  node: AgentNode;
  parent: NodeId;
  tree: TreeView;
  parents?: ParentIndex;
}): SubAgentCard {
  const { node, parent, tree, parents } = params;
  const chain = chainFrom({ parent, tree, ...(parents && { parents }) });

  return {
    id: node.id,
    title: node.title,
    // The stream's convention, which the Renderer indents by: the main agent is 1, its child 2.
    depth: chain.length + 1,
    parent,
    root: chain.at(-1) ?? parent,
    ...(node.status !== undefined && { status: node.status }),
    ...(node.modelId !== undefined && { modelId: node.modelId }),
    state: node.state,
    ...(node.lastOutcome !== undefined && { outcome: node.lastOutcome }),
    ...(node.spawnedBy !== undefined && { spawnedBy: node.spawnedBy }),
  };
}

/**
 * The cards of the sub-agents `parent` has in `tree` as it stands: the start of each, and its end
 * when it has ended. The tree tells of a sub-agent only as it changes, so a reader that comes
 * later gets the ones that already exist here.
 */
export function agentCardsOf(params: { tree: TreeView; parent: NodeId }): ChatItem[] {
  const { tree, parent } = params;
  const parents = parentIndexOf(tree);

  return tree.nodes.flatMap((node): ChatItem[] => {
    if (!isAgent(node) || node.parent !== parent) return [];

    const agent = cardOf({ node, parent, tree, parents });
    const started: ChatItem = { type: 'agent', change: 'started', agent };

    if (node.state === 'running' || node.state === 'idle') return [started];

    return [started, { type: 'agent', change: 'ended', agent }];
  });
}

/** How a node entry changes the sub-agent, or none: an update that says nothing new is no change. */
function changeOf(params: {
  entry: TreeNodeEntry;
  before: TreeView;
}): Extract<ChatItem, { type: 'agent' }>['change'] | undefined {
  const { entry, before } = params;

  if (entry.type === 'node_opened') return 'started';

  if (entry.type === 'node_closed') return 'ended';

  const previous = before.nodes.find(({ id }) => id === entry.node.id);

  return previous?.status === entry.node.status ? undefined : 'status';
}

/** The card an entry that carries a node tells of: only a sub-agent has one, never a task. */
function agentItemsOf(params: {
  entry: TreeNodeEntry;
  before: TreeView;
  after: TreeView;
}): ChatItem[] {
  const { entry, before, after } = params;
  const { node } = entry;

  if (!isAgent(node) || node.parent === undefined) return [];

  const change = changeOf({ entry, before });

  if (change === undefined) return [];

  return [{ type: 'agent', change, agent: cardOf({ node, parent: node.parent, tree: after }) }];
}

/**
 * The row an entry that carries an extension's node tells of: when it opens, when its title, status
 * or `text` changes (an update that says nothing new is none) and when it closes. The main agent
 * (no parent) is the conversation and has no row.
 */
function extensionItemsOf(params: { entry: TreeNodeEntry; before: TreeView }): ChatItem[] {
  const { entry, before } = params;
  const { node } = entry;

  if (!isExtensionNode(node) || node.parent === undefined) return [];

  const previous = before.nodes.find(({ id }) => id === node.id);
  const unchanged =
    entry.type === 'node_updated' &&
    previous !== undefined &&
    isExtensionNode(previous) &&
    previous.title === node.title &&
    previous.status === node.status &&
    previous.text === node.text;

  if (unchanged) return [];

  return [
    {
      type: 'extension_node',
      node: {
        id: node.id,
        kind: node.kind,
        title: node.title,
        state: node.state,
        ...(node.status !== undefined && { status: node.status }),
        text: node.text,
      },
    },
  ];
}

/**
 * What an entry of the tree channel shows, given the tree before and after it: the conversation's
 * notices as they are, a card for a sub-agent that starts, says what it is doing or ends, and a row
 * for a node of an extension's kind. A command or a service is a task, which the main agent's own
 * events tell; the main agent is the conversation itself; an approval has its own watcher. Those
 * give no item.
 */
export function itemsOfTreeEntry(params: {
  entry: TreeChannelEntry;
  before: TreeView;
  after: TreeView;
}): ChatItem[] {
  const { entry, before, after } = params;

  switch (entry.type) {
    case 'queue_changed':
      return [
        {
          type: 'queue_changed',
          queued: entry.queued,
          ...(entry.dropped !== undefined && { dropped: entry.dropped }),
        },
      ];
    case 'prompt_started':
      return [
        {
          type: 'prompt_started',
          text: entry.text,
          messageId: entry.messageId,
          queued: entry.queued,
          ...(entry.attachmentNotices && { attachmentNotices: entry.attachmentNotices }),
        },
      ];
    case 'prompt_refused':
      return [
        {
          type: 'prompt_refused',
          text: entry.text,
          messageId: entry.messageId,
          error: entry.error,
          queued: entry.queued,
        },
      ];
    case 'storage_failed':
      return [{ type: 'storage_failed', error: entry.error }];
    case 'server_restarted':
      if (entry.lostNodeCount === 0 && entry.approvalsGivenUp === 0) return [];

      return [
        {
          type: 'server_restarted',
          lostNodeCount: entry.lostNodeCount,
          approvalsGivenUp: entry.approvalsGivenUp,
        },
      ];
    case 'extension_event':
      return [
        {
          type: 'extension_event',
          extension: entry.extension,
          kind: entry.kind,
          version: entry.version,
          data: entry.data,
          text: entry.text,
        },
      ];
    case 'node_opened':
    case 'node_updated':
    case 'node_closed':
      return [...agentItemsOf({ entry, before, after }), ...extensionItemsOf({ entry, before })];
    default:
      return [];
  }
}
