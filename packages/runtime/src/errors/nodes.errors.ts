import type { NodeId } from '@sheavly/protocol/node/node.types';

/** Why a node operation was refused. */
type NodeFailure =
  | 'unknown_node'
  | 'node_released'
  | 'node_running'
  | 'invalid_transition'
  | 'not_an_agent'
  | 'invalid_outcome'
  | 'inconsistent_node'
  | 'too_many_nodes'
  | 'ids_exhausted'
  | 'invalid_counter'
  | 'invalid_node_id'
  | 'duplicate_node'
  | 'invalid_node_kind'
  | 'not_an_extension_node'
  | 'node_closed'
  | 'entry_quota'
  | 'invalid_entry_type'
  | 'entries_need_sequence'
  | 'cursor_out_of_range'
  | 'duplicate_channel';

/**
 * A node operation was refused: an unknown or released node, a move the node machine does not
 * allow, an agent-only move on another kind, an outcome that does not give the state, a release
 * of a node that is still open, a node past the bound the tree's snapshot holds
 * (`too_many_nodes`), a counter that has no number left a node's id can hold (`ids_exhausted`) or
 * that was started from a number that is not whole or is negative (`invalid_counter`), a restored
 * node's id the counter has not issued (`invalid_node_id`) or a live node already has
 * (`duplicate_node`), a task's node kind that is not `<extension>.<name>` (`invalid_node_kind`), a
 * channel position the log cannot start at, or a second writer for a channel of the conversation
 * itself (`duplicate_channel`). For an extension's node: a node that is not one (`not_an_extension_node`),
 * one that ended and takes nothing more (`node_closed`), an entry past the node's quota
 * (`entry_quota`, the node's or its extension's lifetime budget), an entry whose type is not in the
 * node's extension namespace (`invalid_entry_type`) and an entry on a channel that counts bytes
 * (`entries_need_sequence`).
 */
export class NodeError extends Error {
  override name = 'NodeError';
  readonly reason: NodeFailure;
  /** The node the operation was about, when it was about one. */
  readonly nodeId?: NodeId;

  constructor(params: { reason: NodeFailure; nodeId?: NodeId; message: string }) {
    super(params.message);
    this.reason = params.reason;
    if (params.nodeId !== undefined) this.nodeId = params.nodeId;
  }
}
