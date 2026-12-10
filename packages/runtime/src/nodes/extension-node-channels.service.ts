import { now } from '@sheavly/core/clock/clock.helper';
import type { ChannelWrites } from './channel-writes.service.js';
import {
  beginState,
  byteCursor,
  closedEntry,
  extensionEntry,
  openedExtensionEntry,
  sequenceCursor,
} from './node-channel-entries.utils.js';
import { queueNextEntry } from './next-entry.helper.js';
import type { Begun, ExtensionEntryBody, NodeEntry, NodeRecord } from './nodes.types.js';
import { isOpenState } from './nodes.utils.js';

/**
 * The channels of the nodes of an extension's kind, which a `NodeChannelWriter` stores beside the
 * agents' and the commands': each begins with the node as it is, takes the entries the extension
 * wrote, and closes with the node's state. It shares the writer's maps of begun and closing
 * channels and its writes, so an extension node is stored in the same order as every other.
 */
export class ExtensionNodeChannels {
  readonly #begun: Map<string, Begun>;
  readonly #closing: Map<string, Begun>;
  readonly #writes: ChannelWrites;
  readonly #parentOf: (node: NodeRecord) => { channel?: string; state?: Begun } | undefined;

  constructor(params: {
    begun: Map<string, Begun>;
    closing: Map<string, Begun>;
    writes: ChannelWrites;
    /** The state of `node`'s parent channel, which its `opened` entry links to (none: not stored). */
    parentOf: (node: NodeRecord) => { channel?: string; state?: Begun } | undefined;
  }) {
    this.#begun = params.begun;
    this.#closing = params.closing;
    this.#writes = params.writes;
    this.#parentOf = params.parentOf;
  }

  /**
   * An entry of a node of an extension's kind, from the registry's tree (`opened`, `closed`) or from
   * the node's own channel (`entry`). A node's own `updated` is the tree's only. A node with no
   * extension body, and an entry on a channel that counts bytes, are ignored: only a numbered
   * channel takes entries.
   */
  follow(entry: NodeEntry): void {
    const { node } = entry;

    if (!node.body) return;

    if (entry.type === 'opened') this.#open(node);
    else if (entry.type === 'entry') this.#write({ node, entry: entry.entry });
    else if (entry.type === 'closed') this.#close(node);
  }

  #open(node: NodeRecord): void {
    if (!node.body || !isOpenState(node.state) || this.#begun.has(node.id)) return;

    const parent = this.#parentOf(node);

    if (!parent) return;

    const state = beginState(node.body.cursor);

    this.#begun.set(node.id, state);
    this.#writes.write({ state, parent, entry: openedExtensionEntry({ node, at: now() }) });
  }

  #write(params: { node: NodeRecord; entry: ExtensionEntryBody }): void {
    const { node, entry } = params;
    const state = this.#begun.get(node.id);

    if (state?.kind !== 'sequence' || state.broken) return;

    queueNextEntry({
      writes: this.#writes,
      channel: node.id,
      state,
      build: (cursor) => extensionEntry({ channel: node.id, cursor, at: now(), entry }),
    });
  }

  #close(node: NodeRecord): void {
    const state = this.#begun.get(node.id);

    if (!state) return;

    const cursor =
      state.kind === 'sequence' ? sequenceCursor(state.next) : byteCursor(state.offset);

    this.#begun.delete(node.id);
    this.#closing.set(node.id, state);
    this.#writes.write({ state, entry: closedEntry({ node, at: now(), cursor }) });
  }
}
