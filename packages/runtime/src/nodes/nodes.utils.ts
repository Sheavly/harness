import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import type { CallId } from '@sheavly/protocol/message/message.types';
import { BLANK_PATTERN, MAX_NODE_CALL_ID_CHARS } from '@sheavly/protocol/node/node.constants';
import type { NodeId } from '@sheavly/protocol/node/node.types';
import { HEAD_FACTOR, NOT_ONE_LINE } from './nodes.constants.js';
import type { ExtensionNodeKind, NodeRecord, NodeState } from './nodes.types.js';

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

/**
 * A tool call's id as a node holds it: cut to the wire's cap. A provider's ids are far shorter, but
 * a local server may send any string, and one node over the cap would fail every snapshot of the
 * tree. A session keeps the id it was given (`SessionNodes`); the node's is for display.
 */
export function callIdOnNode(callId: CallId): CallId {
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

/** Whether a node in `state` is still open: running, or idle between prompts (an agent's). */
export function isOpenState(state: NodeState): boolean {
  return state === 'running' || state === 'idle';
}

/**
 * Whether `caller` may see `node`: the node it started, one nobody started, or any node when the
 * caller names no one (the host's own reads). Another node's children read as unknown.
 */
export function isVisibleTo(params: { node: NodeRecord; caller: NodeId | undefined }): boolean {
  const { node, caller } = params;

  return caller === undefined || node.parent === undefined || node.parent === caller;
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
