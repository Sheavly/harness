import { MAX_NODE_ENTRIES, MAX_NODE_ENTRY_BYTES } from '@sheavly/protocol/node/node.constants';
import type { NodeId } from '@sheavly/protocol/node/node.types';
import { NodeError } from '../errors/nodes.errors.js';
import { MAX_EXTENSION_ENTRIES_TOTAL, MAX_EXTENSION_ENTRY_BYTES_TOTAL } from './nodes.constants.js';

/** What has been written so far: how many entries and how many bytes. */
type Used = { entries: number; bytes: number };

/**
 * How much each node's channel holds of what an extension wrote, against the most a node may hold
 * (`MAX_NODE_ENTRIES` entries and `MAX_NODE_ENTRY_BYTES` bytes together), and how much each
 * extension has written in the conversation in all, against its lifetime budget
 * (`MAX_EXTENSION_ENTRIES_TOTAL` and `MAX_EXTENSION_ENTRY_BYTES_TOTAL`). The node's count goes with
 * the node when it is released; the extension's never does. The `opened` and `closed` entries are
 * the host's and never counted. An entry that fits neither budget is refused whole and counts for
 * nothing, so a node stays usable for entries that do.
 */
export class EntryQuota {
  readonly #nodes = new Map<NodeId, Used>();
  readonly #extensions = new Map<string, Used>();

  /**
   * Counts one entry (or one applied change) of `bytes` bytes against `nodeId`'s quota and against
   * the lifetime budget of `extension`, which owns the node. Throws `NodeError` (`entry_quota`)
   * when it is past either count or either total of bytes; the message names the budget, the
   * node's or the extension's, with its limit, and never the entry.
   */
  take(params: { nodeId: NodeId; extension: string; bytes: number }): void {
    const { nodeId, extension, bytes } = params;
    const node = this.#nodes.get(nodeId) ?? { entries: 0, bytes: 0 };
    const total = this.#extensions.get(extension) ?? { entries: 0, bytes: 0 };

    // A size that is not a number (NaN) or is negative would pass every comparison below and put a
    // value into the counters that switches the byte limits off, so it is refused as the entry it is.
    if (!Number.isFinite(bytes) || bytes < 0) {
      throw this.#refused({
        nodeId,
        message: `An entry of node ${nodeId} has a size that is not a number of bytes`,
      });
    }

    if (node.entries >= MAX_NODE_ENTRIES) {
      throw this.#refused({
        nodeId,
        message: `Node ${nodeId} already holds ${String(MAX_NODE_ENTRIES)} entries, the most a node may`,
      });
    }

    if (node.bytes + bytes > MAX_NODE_ENTRY_BYTES) {
      throw this.#refused({
        nodeId,
        message: `This entry would take node ${nodeId} past ${String(MAX_NODE_ENTRY_BYTES)} bytes of entries, the most a node may hold`,
      });
    }

    if (total.entries >= MAX_EXTENSION_ENTRIES_TOTAL) {
      throw this.#refused({
        nodeId,
        message: `The extension has already written ${String(MAX_EXTENSION_ENTRIES_TOTAL)} entries in this conversation, the most an extension may, released nodes included`,
      });
    }

    if (total.bytes + bytes > MAX_EXTENSION_ENTRY_BYTES_TOTAL) {
      throw this.#refused({
        nodeId,
        message: `This entry would take the extension past ${String(MAX_EXTENSION_ENTRY_BYTES_TOTAL)} bytes of entries in this conversation, the most an extension may write, released nodes included`,
      });
    }

    this.#nodes.set(nodeId, { entries: node.entries + 1, bytes: node.bytes + bytes });
    this.#extensions.set(extension, { entries: total.entries + 1, bytes: total.bytes + bytes });
  }

  /** Forgets a released node's own count. The extension's lifetime total stays. */
  forget(nodeId: NodeId): void {
    this.#nodes.delete(nodeId);
  }

  #refused(params: { nodeId: NodeId; message: string }): NodeError {
    return new NodeError({ reason: 'entry_quota', ...params });
  }
}
