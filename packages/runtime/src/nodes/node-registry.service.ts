import { now } from '@sheavly/core/clock/clock.helper';
import { isInNamespace, jsonBytes } from '@sheavly/protocol/extension/extension.utils';
import type { ModelEffort, ModelId } from '@sheavly/protocol/model/model.types';
import { MAX_NODE_STATUS_CHARS } from '@sheavly/protocol/node/node.constants';
import type { NodeId } from '@sheavly/protocol/node/node.types';
import type { RunOutcome } from '@sheavly/protocol/session/session.types';
import { NODE_STATE_OF_OUTCOME } from '@sheavly/protocol/status/status.constants';
import { canTransition } from '@sheavly/protocol/status/status.utils';
import { NodeError } from '../errors/nodes.errors.js';
import { ChannelLog } from './channel-log.service.js';
import { EntryQuota } from './entry-quota.service.js';
import { NodeIds } from './node-ids.service.js';
import type {
  ExtensionEntryBody,
  ExtensionFields,
  NodeRecord,
  NodeState,
  OpenNode,
  ReadableChannel,
  RestoredNode,
} from './nodes.types.js';
import { extensionNodeFitsTree } from './tree-channel-entries.utils.js';
import {
  applyExtensionFields,
  assertConsistentNode,
  assertNodeNotHeld,
  assertNodeRoom,
  changedExtensionFields,
  closedNodeError,
  copyOfNode,
  depthOf,
  extensionFieldsBytes,
  extensionOfKind,
  isOpenState,
  isVisibleTo,
  newNodeRecord,
  oneLineOf,
  subtreeOf,
  titleLineOf,
} from './nodes.utils.js';

/** How a node of any kind other than an agent ends; an agent ends with how its last run did. */
type WorkEnd = Extract<NodeState, 'completed' | 'failed' | 'cancelled'>;

/**
 * Every node of one conversation, whatever its kind: the main agent, a sub-agent, a command, a
 * service, a kind an extension adds. It owns each node's lifecycle through the protocol's one
 * status machine (`STATUS_TABLE.node`): a move the table does not list is refused, and a node
 * reaches a terminal state once, on every path. It keeps who started each node, so a caller sees
 * only what it owns, and the release rules of finished nodes.
 *
 * It appends each change to the node's own channel and to the conversation's tree channel
 * (`ReadableChannel`), in memory. A node's id is minted here from the conversation's `NodeIds`, a
 * counter that only goes up, so an id is never taken again: not after its node is released, and,
 * when a reopened conversation hands in the counter it read from its store, not by one of this life
 * either.
 */
export class NodeRegistry {
  readonly #nodes = new Map<NodeId, NodeRecord>();
  readonly #channels = new Map<NodeId, ChannelLog>();
  readonly #tree = new ChannelLog();
  readonly #quota = new EntryQuota();
  readonly #ids: NodeIds;
  /** The nodes put back under the id a stored conversation gave them, whose channel the store holds. */
  readonly #restoredIds = new Set<NodeId>();

  /** `ids` is `NodeIds.readStored` for a reopened conversation, and a new counter otherwise. */
  constructor(options: { ids?: NodeIds } = {}) {
    this.#ids = options.ids ?? new NodeIds();
  }

  /** What exists and what changed, for every node: the channel a sidebar reads. */
  get tree(): ReadableChannel {
    return this.#tree;
  }

  /** The ids of the nodes `restore` put back under their stored id: a copy, as of now. */
  restoredIds(): ReadonlySet<NodeId> {
    return new Set(this.#restoredIds);
  }

  /** Starts a node, running, under `parent` (unknown or released: refused). */
  open(params: OpenNode): NodeRecord {
    return this.#add({ ...params, state: 'running', startedAt: now() });
  }

  /**
   * Puts back a node a stored conversation had, as it was: open, idle or ended. Its channel begins
   * with `opened` as it is restored, and, for one that ended, `closed`. With an `id` the node
   * keeps the id it had (a reopened conversation goes on with it): the counter must have issued it
   * (`invalid_node_id`) and no live node may have it (`duplicate_node`); without one an id is
   * minted. Throws when the pieces contradict each other (`isConsistentNode`).
   */
  restore(params: RestoredNode): NodeRecord {
    const node = this.#add(params);

    if (!isOpenState(node.state)) this.#append({ type: 'closed', node });

    return copyOfNode(node);
  }

  get(id: NodeId): NodeRecord | undefined {
    const node = this.#nodes.get(id);

    return node && copyOfNode(node);
  }

  /** Every node, or with a `caller` only the nodes under it, at any depth, and what nobody started. */
  list(caller?: NodeId): NodeRecord[] {
    return [...this.#nodes.values()]
      .filter((node) => isVisibleTo({ node, caller, nodes: this.#nodes }))
      .map(copyOfNode);
  }

  /** The nodes `id` started directly. */
  children(id: NodeId): NodeRecord[] {
    return this.list().filter((node) => node.parent === id);
  }

  /** `id` and every ancestor, up to the root (last). */
  lineage(id: NodeId): NodeRecord[] {
    const found: NodeRecord[] = [];

    for (let next: NodeId | undefined = id; next !== undefined; next = found.at(-1)?.parent) {
      found.push(this.#require(next));
    }

    return found.map(copyOfNode);
  }

  /** How deep `id` is: the main agent is 1, a sub-agent of it 2. */
  depth(id: NodeId): number {
    return depthOf({ node: this.#require(id), nodes: this.#nodes });
  }

  /** The tree as it stands, and the position to read on from. */
  snapshot(): { nodes: NodeRecord[]; cursor: number } {
    return { nodes: this.list(), cursor: this.#tree.next };
  }

  /** One node's own channel. Throws for an unknown or released node. */
  channel(id: NodeId): ReadableChannel {
    this.#require(id);

    const channel = this.#channels.get(id);

    if (!channel) throw this.#missing(id);

    return channel;
  }

  /**
   * What an agent says it is doing now. Ignored once the node ended, when it has nothing in it, or
   * when it is the status the node already has (a log entry for no change would only grow the
   * channel); returns whether it changed.
   */
  setStatus(params: { id: NodeId; status: string }): boolean {
    const node = this.#require(params.id);
    const status = oneLineOf({ text: params.status, max: MAX_NODE_STATUS_CHARS });

    if (!isOpenState(node.state) || status === undefined || status === node.status) return false;

    node.status = status;
    this.#append({ type: 'updated', node });

    return true;
  }

  /**
   * Retitles a node, made one line and capped as a title is when a node opens. Ignored once the
   * node ended, when nothing is left of the title after that, or when it is the title the node
   * already has; returns whether it changed. Announced on the tree as an update.
   */
  setTitle(params: { id: NodeId; title: string }): boolean {
    const node = this.#require(params.id);
    const title = titleLineOf(params.title);

    if (!isOpenState(node.state) || title === undefined || title === node.title) return false;

    node.title = title;
    this.#append({ type: 'updated', node });

    return true;
  }

  /** The model a node runs on. Returns whether it changed: the same model and effort do not. */
  setModel(params: { id: NodeId; modelId: ModelId; effort?: ModelEffort | undefined }): boolean {
    const { id, modelId, effort } = params;
    const node = this.#require(id);

    if (!isOpenState(node.state) || (node.modelId === modelId && node.effort === effort)) {
      return false;
    }

    node.modelId = modelId;
    if (effort) node.effort = effort;
    else delete node.effort;
    this.#append({ type: 'updated', node });

    return true;
  }

  /**
   * Sets what an extension's node shows: its title, status text, `data` and `text`, each as given:
   * the host checked them before, so unlike an agent's status they are not made one line here. A
   * change is announced on the tree as an update. Returns whether anything changed. Throws
   * `not_an_extension_node` for a node that holds no extension body, `node_closed` for one that
   * ended, which takes no more changes, and `entry_quota` when the change would pass the node's
   * quota or its extension's lifetime budget (`EntryQuota`): a change that alters something counts
   * as one entry plus the bytes of the fields it alters, one that alters nothing is free, and a
   * refused one sets nothing. The caller checked the fields, and that they fit the tree
   * (`extensionFieldsFit`).
   */
  setExtensionFields(params: { id: NodeId; fields: ExtensionFields }): boolean {
    const node = this.#require(params.id);

    if (!node.body) {
      throw new NodeError({
        reason: 'not_an_extension_node',
        nodeId: node.id,
        message: `Node ${node.id} is a ${node.kind}: it has no extension fields`,
      });
    }

    if (!isOpenState(node.state)) throw closedNodeError(node);

    const changed = changedExtensionFields({ node, fields: params.fields });

    if (Object.keys(changed).length === 0) return false;

    this.#quota.take({
      nodeId: node.id,
      extension: extensionOfKind(node.kind),
      bytes: extensionFieldsBytes(changed),
    });
    applyExtensionFields({ node, fields: changed });
    this.#append({ type: 'updated', node });

    return true;
  }

  /**
   * Whether the tree could carry node `id` whole with `fields` set: its entry at its widest is at
   * most `MAX_TREE_ENTRY_CHARS`. Changes nothing. Throws like `get` for an unknown node; meant for
   * a node of an extension's kind.
   */
  extensionFieldsFit(params: { id: NodeId; fields: ExtensionFields }): boolean {
    const candidate = copyOfNode(this.#require(params.id));

    applyExtensionFields({ node: candidate, fields: params.fields });

    return extensionNodeFitsTree(candidate);
  }

  /**
   * Whether node `id` is a live node of an extension kind in `extension`'s namespace: the rule
   * `emitEntry` holds an extension to, and the one a view's `node-entries` source is held to
   * (`source_not_owned`). Another extension's node, a built-in node, an unknown one and a released
   * one all answer false, so the answer says nothing about which exist.
   */
  ownsNode(params: { extension: string; id: NodeId }): boolean {
    const node = this.#nodes.get(params.id);

    return (
      node?.body !== undefined && isInNamespace({ extension: params.extension, name: node.kind })
    );
  }

  /**
   * Writes `entry` on the channel of node `id`, which must be a node of a kind in `extension`'s
   * namespace: another extension's node, a built-in node, an unknown one and a released one are all
   * refused as `unknown_node`, so the answer says nothing about which exist. The entry goes on the
   * node's own channel and never on the tree. Throws `node_closed` once the node ended,
   * `invalid_entry_type` for an entry type outside `extension`'s namespace, `entries_need_sequence`
   * for a node whose channel counts bytes, and `entry_quota` past the node's quota or the
   * extension's lifetime budget (`EntryQuota`). The caller checked the entry's `data` and `text`.
   */
  emitEntry(params: { extension: string; id: NodeId; entry: ExtensionEntryBody }): void {
    const { extension, id, entry } = params;
    const node = this.#nodes.get(id);

    if (!node?.body || !this.ownsNode({ extension, id })) {
      throw new NodeError({ reason: 'unknown_node', nodeId: id, message: `No node ${id}` });
    }

    if (!isOpenState(node.state)) throw closedNodeError(node);

    if (!isInNamespace({ extension, name: entry.type })) {
      throw new NodeError({
        reason: 'invalid_entry_type',
        nodeId: id,
        message: `An entry on node ${id} must have a type in the namespace of its extension`,
      });
    }

    if (node.body.cursor !== 'sequence') {
      throw new NodeError({
        reason: 'entries_need_sequence',
        nodeId: id,
        message: `Node ${id} counts its channel in bytes: only a numbered channel takes entries`,
      });
    }

    this.#quota.take({ nodeId: id, extension, bytes: jsonBytes(entry) });
    // Not on the tree: a node's entries must not push the lifecycle out of the tree's log.
    this.#channels.get(id)?.append({ type: 'entry', node, entry });
  }

  /**
   * A conversation's prompt finished and the agent stays open for the next: `outcome` is how that
   * run ended. Only a running agent goes idle; for any other state this does nothing and returns
   * false. Throws for a node that is not an agent: only an agent has a between-prompts state.
   */
  idle(params: { id: NodeId; outcome: RunOutcome }): boolean {
    const node = this.#requireAgent(params.id);

    if (node.state !== 'running') return false;

    this.#move({ node, to: 'idle' });
    node.lastOutcome = params.outcome;
    this.#append({ type: 'updated', node });

    return true;
  }

  /** The next prompt starts: an idle agent runs again. Throws for any other state. */
  resume(id: NodeId): void {
    const node = this.#requireAgent(id);

    this.#move({ node, to: 'running' });
    this.#append({ type: 'updated', node });
  }

  /**
   * Ends an agent for good, with how its last run finished: its state is the one that outcome
   * gives. Ending again keeps the first ending and returns false.
   */
  endAgent(params: { id: NodeId; outcome: RunOutcome }): boolean {
    const { id, outcome } = params;

    return this.#close({
      node: this.#requireAgent(id),
      state: NODE_STATE_OF_OUTCOME[outcome],
      outcome,
    });
  }

  /** Ends a command, a service or an extension's node. Ending again keeps the first ending. */
  endWork(params: { id: NodeId; state: WorkEnd }): boolean {
    const node = this.#require(params.id);

    if (node.kind === 'agent') {
      throw new NodeError({
        reason: 'invalid_outcome',
        nodeId: node.id,
        message: `Node ${node.id} is an agent: it ends with the outcome of its last run (endAgent)`,
      });
    }

    return this.#close({ node, state: params.state });
  }

  /**
   * Closes a node the server stopped under as `lost`. It is the repair of a reopened conversation,
   * for a node that was open when the process ended: a live node ends through `endAgent` or
   * `endWork`, never through this. Returns false for one that already ended.
   */
  lose(id: NodeId): boolean {
    return this.#close({ node: this.#require(id), state: 'lost' });
  }

  /**
   * Forgets the ended node `id` and every node under it, and returns what went, as it last was.
   * Throws `node_running` before removing anything when one of them is still open. Their ids are
   * never taken again.
   */
  release(id: NodeId): NodeRecord[] {
    const subtree = this.subtree(id);
    const open = subtree.find((node) => isOpenState(node.state));

    if (open) {
      throw new NodeError({
        reason: 'node_running',
        nodeId: open.id,
        message: `Node ${open.id} is ${open.state}; only ended nodes can be released`,
      });
    }

    for (const node of subtree) {
      this.#nodes.delete(node.id);
      this.#channels.delete(node.id);
      this.#quota.forget(node.id);
    }

    return subtree;
  }

  /** `id` and every node under it, as copies, `id` first. Throws for an unknown or released node. */
  subtree(id: NodeId): NodeRecord[] {
    return subtreeOf({ id: this.#require(id).id, nodes: this.#nodes }).map(copyOfNode);
  }

  /**
   * Whether `id` was a node of this registry, or of the life a stored conversation had before it,
   * that is not one now (`NodeIds.isReleased`).
   */
  isReleased(id: NodeId): boolean {
    return this.#ids.isReleased({ id, live: this.#nodes.keys() });
  }

  #add(params: RestoredNode & { state: NodeState; startedAt: number }): NodeRecord {
    const { parent, kind, id: given } = params;

    if (parent !== undefined) this.#require(parent);

    assertNodeRoom(this.#nodes.size);

    const id = given === undefined ? this.#ids.next(kind) : this.#ids.adopt({ id: given, kind });

    if (given !== undefined) assertNodeNotHeld({ id, nodes: this.#nodes });

    // `id` last: a restored node's own, or the one minted, never the `undefined` of a node with none.
    const node = newNodeRecord({ ...params, id });

    assertConsistentNode(node);

    // Spent only now that the node is accepted: a refused start leaves no number to read as
    // released. A node put back under its stored id spends none: the counter is past it already.
    if (given === undefined) this.#ids.spend();
    else this.#restoredIds.add(id);

    this.#nodes.set(node.id, node);
    this.#channels.set(node.id, new ChannelLog());
    this.#append({ type: 'opened', node });

    return copyOfNode(node);
  }

  #close(params: { node: NodeRecord; state: NodeState; outcome?: RunOutcome }): boolean {
    const { node, state, outcome } = params;

    if (!isOpenState(node.state)) return false;

    this.#move({ node, to: state });
    node.endedAt = now();
    if (outcome) node.lastOutcome = outcome;
    this.#append({ type: 'closed', node });

    return true;
  }

  /** Moves `node` to `to` if the status table lists the move, and throws otherwise. */
  #move(params: { node: NodeRecord; to: NodeState }): void {
    const { node, to } = params;

    if (!canTransition({ machine: 'node', from: node.state, to })) {
      throw new NodeError({
        reason: 'invalid_transition',
        nodeId: node.id,
        message: `Node ${node.id} is ${node.state}; it cannot become ${to}`,
      });
    }

    node.state = to;
  }

  #append(params: { type: 'opened' | 'updated' | 'closed'; node: NodeRecord }): void {
    this.#channels.get(params.node.id)?.append(params);
    this.#tree.append(params);
  }

  #require(id: NodeId): NodeRecord {
    const node = this.#nodes.get(id);

    if (!node) throw this.#missing(id);

    return node;
  }

  #requireAgent(id: NodeId): NodeRecord {
    const node = this.#require(id);

    if (node.kind !== 'agent') {
      throw new NodeError({
        reason: 'not_an_agent',
        nodeId: id,
        message: `Node ${id} is a ${node.kind}: only an agent goes idle and runs again`,
      });
    }

    return node;
  }

  #missing(id: NodeId): NodeError {
    return this.isReleased(id)
      ? new NodeError({ reason: 'node_released', nodeId: id, message: `Node ${id} was released` })
      : new NodeError({ reason: 'unknown_node', nodeId: id, message: `No node ${id}` });
  }
}
