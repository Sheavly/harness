import { jsonBytes } from '@sheavly/protocol/extension/extension.utils';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import type { CallId } from '@sheavly/protocol/message/message.types';
import { counterOfNodeId } from '@sheavly/protocol/node/node-id.utils';
import {
  BLANK_PATTERN,
  MAX_NODE_CALL_ID_CHARS,
  MAX_NODE_STATUS_CHARS,
  MAX_NODE_TITLE_CHARS,
  MAX_TREE_NODES,
} from '@sheavly/protocol/node/node.constants';
import type { NodeId } from '@sheavly/protocol/node/node.types';
import { isConsistentNode } from '@sheavly/protocol/node/node.utils';
import { NodeError } from '../errors/nodes.errors.js';
import { DEFAULT_EXTENSION_SHAPE, HEAD_FACTOR, NOT_ONE_LINE, UNTITLED } from './nodes.constants.js';
import type {
  ExtensionFields,
  ExtensionNodeKind,
  NodeRecord,
  NodeState,
  RestoredNode,
} from './nodes.types.js';

/**
 * `text` as a node's title or status on the wire: the characters a line cannot hold become spaces,
 * runs of space become one, and it is cut to `max`. Undefined when nothing is left, or only text
 * that draws as nothing, in the first `max * HEAD_FACTOR` characters, so a caller picks what
 * stands for a blank. A command's description or an
 * agent's status report can be anything; the schema refuses what is not one line.
 */
export function oneLineOf(params: { text: string; max: number }): string | undefined {
  // Cut first, generously, so a huge input costs no more than a long one: whitespace squeezed out
  // of the head can only shorten it, and a character is at most two UTF-16 units.
  const head = params.text.slice(0, params.max * HEAD_FACTOR);
  const line = head.replace(NOT_ONE_LINE, ' ').replaceAll(/\s+/gu, ' ').trim();
  const cut = Array.from(line).slice(0, params.max).join('').trim();

  return BLANK_PATTERN.test(cut) ? undefined : cut;
}

/** `text` as a node's title on the wire (`oneLineOf` at the title cap); undefined when nothing is left. */
export function titleLineOf(text: string): string | undefined {
  return oneLineOf({ text, max: MAX_NODE_TITLE_CHARS });
}

/**
 * A tool call's id as a node holds it: cut to the wire's cap. A provider's ids are far shorter, but
 * a local server may send any string, and one node over the cap would fail every snapshot of the
 * tree. A session keeps the id it was given (`SessionNodes`); the node's is for display.
 */
function callIdOnNode(callId: CallId): CallId {
  return callIdSchema.parse(callId.slice(0, MAX_NODE_CALL_ID_CHARS));
}

/**
 * Whether `name` has the shape of a kind an extension adds, `<extension>.<name>`: it narrows the
 * type only: a non-empty extension, a dot and a non-empty name. The built-in kinds have no dot, so
 * none of them passes.
 */
export function isExtensionNodeKind(name: string): name is ExtensionNodeKind {
  return /^[^.]+\.[^.].*$/u.test(name);
}

/**
 * The record of a node with the given `id`: its title and status made one line, and, for a kind
 * an extension adds, an empty body in the shape it was contributed with. It does not check that the
 * pieces agree (`isConsistentNode`) or that its parent exists.
 */
export function newNodeRecord(
  params: RestoredNode & { id: NodeId; startedAt: number },
): NodeRecord {
  const { id, kind, parent, title, state, startedAt } = params;
  const status =
    params.status === undefined
      ? undefined
      : oneLineOf({ text: params.status, max: MAX_NODE_STATUS_CHARS });

  return {
    id,
    kind,
    title: oneLineOf({ text: title, max: MAX_NODE_TITLE_CHARS }) ?? UNTITLED,
    state,
    startedAt,
    ...(parent && { parent }),
    ...(status !== undefined && { status }),
    ...(params.endedAt !== undefined && { endedAt: params.endedAt }),
    ...(params.spawnedBy !== undefined && { spawnedBy: callIdOnNode(params.spawnedBy) }),
    ...(params.sessionId !== undefined && kind === 'agent' && { sessionId: params.sessionId }),
    ...(params.modelId && { modelId: params.modelId }),
    ...(params.effort && { effort: params.effort }),
    ...(params.lastOutcome && { lastOutcome: params.lastOutcome }),
    ...(isExtensionNodeKind(kind) && {
      body: { ...DEFAULT_EXTENSION_SHAPE, ...params.shape, data: {} },
    }),
  };
}

/** `node` as a copy a caller may keep: its extension body, which the registry replaces and never edits, is copied too. */
export function copyOfNode(node: NodeRecord): NodeRecord {
  return { ...node, ...(node.body && { body: { ...node.body } }) };
}

/** The extension a node of kind `<extension>.<name>` belongs to: the namespace of its kind. */
export function extensionOfKind(kind: string): string {
  const dot = kind.indexOf('.');

  return dot < 0 ? kind : kind.slice(0, dot);
}

/** The part of `fields` that differs from what `node` holds: nothing in it means nothing would change. */
export function changedExtensionFields(params: {
  node: NodeRecord;
  fields: ExtensionFields;
}): ExtensionFields {
  const { node, fields } = params;
  const { body } = node;

  return {
    ...(fields.title !== undefined && fields.title !== node.title && { title: fields.title }),
    ...(fields.status !== undefined && fields.status !== node.status && { status: fields.status }),
    ...(fields.data !== undefined &&
      JSON.stringify(fields.data) !== JSON.stringify(body?.data) && { data: fields.data }),
    ...(fields.text !== undefined && fields.text !== body?.text && { text: fields.text }),
  };
}

/**
 * What changing `fields` costs against the entry quotas: the UTF-8 bytes of the fields, a `data`
 * as its JSON. One change counts as one entry, whatever it holds.
 */
export function extensionFieldsBytes(fields: ExtensionFields): number {
  const encoder = new TextEncoder();
  const { title, status, text, data } = fields;
  const strings = [title, status, text].filter((value) => value !== undefined);

  return (
    strings.reduce((sum, value) => sum + encoder.encode(value).length, 0) +
    (data === undefined ? 0 : jsonBytes(data))
  );
}

/**
 * Puts `fields` on `node`, the live record. A node with no extension body takes no `data` or
 * `text`. The fields were checked by the caller, so a title is kept as given, not made one line.
 */
export function applyExtensionFields(params: { node: NodeRecord; fields: ExtensionFields }): void {
  const { node, fields } = params;
  const { body } = node;

  if (fields.title !== undefined) node.title = fields.title;
  if (fields.status !== undefined) node.status = fields.status;

  if (body && (fields.data !== undefined || fields.text !== undefined)) {
    node.body = {
      ...body,
      ...(fields.data !== undefined && { data: fields.data }),
      ...(fields.text !== undefined && { text: fields.text }),
    };
  }
}

/** Whether a node in `state` is still open: running, or idle between prompts (an agent's). */
export function isOpenState(state: NodeState): boolean {
  return state === 'running' || state === 'idle';
}

/**
 * Whether `caller` may see `node`: any node under it, at any depth, one nobody started, or any node
 * when the caller names no one (the host's own reads). A node under another branch reads as
 * unknown. `nodes` is the registry's own map, for the walk up from `node`.
 */
export function isVisibleTo(params: {
  node: NodeRecord;
  caller: NodeId | undefined;
  nodes: ReadonlyMap<NodeId, NodeRecord>;
}): boolean {
  const { node, caller, nodes } = params;

  if (caller === undefined || node.parent === undefined) return true;

  // A parent is always added before its children, so the walk ends at a root.
  for (let up: NodeId | undefined = node.parent; up !== undefined; up = nodes.get(up)?.parent) {
    if (up === caller) return true;
  }

  return false;
}

/** `id` and every node under it, from the registry's own map, `id` first. */
export function subtreeOf(params: {
  id: NodeId;
  nodes: ReadonlyMap<NodeId, NodeRecord>;
}): NodeRecord[] {
  const { id, nodes } = params;
  const root = nodes.get(id);

  if (!root) return [];

  const found = [root];

  // A node is always added after its parent, so one pass over the list finds every descendant.
  for (const node of nodes.values()) {
    if (node.parent !== undefined && found.some((member) => member.id === node.parent)) {
      found.push(node);
    }
  }

  return found;
}

/** The refusal of a change to a node that has ended. */
export function closedNodeError(node: NodeRecord): NodeError {
  return new NodeError({
    reason: 'node_closed',
    nodeId: node.id,
    message: `Node ${node.id} is ${node.state}: it takes no more changes or entries`,
  });
}

/**
 * Refuses (`too_many_nodes`) one more node when `held` already is as many as the tree's snapshot
 * holds, ended ones included: finished work is released at the turn boundary, which makes room.
 */
export function assertNodeRoom(held: number): void {
  if (held < MAX_TREE_NODES) return;

  throw new NodeError({
    reason: 'too_many_nodes',
    message: `${String(MAX_TREE_NODES)} nodes are already held; release finished ones first`,
  });
}

/**
 * Refuses (`duplicate_node`) putting back a node under an id a live node of `nodes` already has, or
 * whose number a live node has under another letter: the number is the identity (`a3` and `x3` are
 * one node's), the letter is for a reader.
 */
export function assertNodeNotHeld(params: {
  id: NodeId;
  nodes: ReadonlyMap<NodeId, NodeRecord>;
}): void {
  const { id, nodes } = params;
  const counter = counterOfNodeId(id);
  const held =
    nodes.has(id) ||
    (counter !== undefined && [...nodes.keys()].some((live) => counterOfNodeId(live) === counter));

  if (!held) return;

  throw new NodeError({
    reason: 'duplicate_node',
    nodeId: id,
    message: `Node ${id} is already held: it cannot be put back as well`,
  });
}

/** Refuses (`inconsistent_node`) a node whose state, end time and outcome contradict each other. */
export function assertConsistentNode(node: NodeRecord): void {
  if (isConsistentNode(node)) return;

  throw new NodeError({
    reason: 'inconsistent_node',
    message: `A node cannot be ${node.state} with that end time and outcome`,
  });
}

/** How many nodes lie between `node` and the root, counting both: the main agent is 1. */
export function depthOf(params: {
  node: NodeRecord;
  nodes: ReadonlyMap<NodeId, NodeRecord>;
}): number {
  const { nodes } = params;
  let depth = 1;

  for (let parent = params.node.parent; parent !== undefined; parent = nodes.get(parent)?.parent) {
    depth += 1;
  }

  return depth;
}
