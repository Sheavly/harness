import type { StoreError } from '@sheavly/core/errors/store.errors';
import type { NodeCommandError } from '@sheavly/runtime/errors/node-commands.errors';
import type { ConversationsError } from '../errors/conversations.errors.js';

/**
 * How each way a command to a node is refused is told to a caller: a node that is not there is
 * `not_found`, one that has ended `node_ended`, and a command its kind cannot take `bad_request`.
 */
export const NODE_COMMAND_REFUSALS: Record<
  NodeCommandError['reason'],
  ConversationsError['reason']
> = {
  unknown_node: 'not_found',
  node_ended: 'node_ended',
  cannot_cancel: 'bad_request',
  cannot_message: 'bad_request',
  // The agent has not taken what is waiting for it: the sender tries again later, as for a full queue.
  inbox_full: 'cannot_queue',
};

/**
 * The most channel ids a `StoredChannelsProblem` lists: the true count is told beside them, so a
 * conversation with thousands of unreadable channels writes one short line, not thousands of ids.
 */
export const MAX_PROBLEM_CHANNELS = 8;

/**
 * The reasons of a `StoreError` that stop the migration for good: a log that breaks the append
 * rule, or a bad name, which no retry changes, so the failure is kept and the next open with
 * every channel as it was does not try again. Every other reason (`quota`, `failed`: a full disk,
 * a descriptor limit, permissions) can pass, so the next open tries again. A list of the ones to
 * keep, so a reason added to the store later is not kept until it is named here.
 */
export const RECORDED_STORE_REASONS: readonly StoreError['reason'][] = ['invalid'];

/** What a tool call's result says when the process ended before the call returned. */
export const INTERRUPTED_CALL =
  'The conversation was interrupted before this tool finished, so it returned nothing. Check its effects before relying on it.';
