import { now } from '@sheavly/core/clock/clock.helper';
import type { StoreError } from '@sheavly/core/errors/store.errors';
import type { ConversationStore } from '@sheavly/core/store/store.types';
import type { StoredAttachment } from '@sheavly/protocol/attachment/attachment.types';
import type { RunStartCause } from '@sheavly/protocol/channel/channel.types';
import type { EntryEvent } from '@sheavly/protocol/event/event.types';
import type { ItemEvent } from '@sheavly/protocol/item/item.types';
import type { MessageId } from '@sheavly/protocol/message/message.types';
import type { NodeId } from '@sheavly/protocol/node/node.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { TaskInfo } from '@sheavly/protocol/task/task.types';
import type { EventRecord, FeedRecord, ItemRecord } from '../sessions/sessions.types.js';
import type { TaskRegistry } from '../tasks/tasks.service.js';
import { ChannelFollowers } from './channel-followers.service.js';
import { followSources } from './channel-sources.helper.js';
import { ChannelWrites } from './channel-writes.service.js';
import type { ConversationOrder } from './conversation-order.service.js';
import { isReplacedByItem, itemEntry } from './item-entry.utils.js';
import { closeLostChannels } from './lost-channels.helper.js';
import { ExtensionNodeChannels } from './extension-node-channels.service.js';
import { queueNextEntry } from './next-entry.helper.js';
import {
  byteCursor,
  closedEntry,
  eventEntry,
  isTreeOnlyEvent,
  openedAgentEntry,
  openedWorkEntry,
  parentMissing,
  runStartedEntry,
  sequenceCursor,
  updatedEntry,
} from './node-channel-entries.utils.js';
import type { NodeRegistry } from './node-registry.service.js';
import type {
  Begun,
  ChannelEvent,
  LostChannels,
  NodeChannelStorage,
  NodeEntry,
  NodeRecord,
  ResumedAgentChannel,
  ResumeSources,
  RunSource,
} from './nodes.types.js';
import { isOpenState } from './nodes.utils.js';
import { OpenItems } from './open-items.service.js';
import { readStoredAgentChannels } from './resumed-agent.helper.js';
import { resumedStartOf, resumeSourcesOf } from './resumed-agent.utils.js';

/**
 * Stores each node's channel as its own log: `opened`, then, for an agent, an `updated` for each
 * change while it lives, a `run_started` where a run of it begins (`noteRunStarted`, told by the
 * host for the main agent) and an `event` for each loop event its session sends (`hear`), then
 * `closed`. It is told what the registry does (`startAgent`, `followAgent`), what a task does
 * (`openWork`, `closeWork`) and what the loop publishes, numbers each entry as it is told, and
 * writes them one after another, in the order they happened.
 *
 * An agent's channel is always in the item form: the `opened` entry carries `format`, and each
 * completed item is stored as one `item` entry (`hear`), in the order things were told. The
 * events the items replace (`ITEM_REPLACED_EVENT_TYPES`) are still published by the loop and still
 * heard here, and are not stored. The writer also sends an agent's items to the channel's
 * followers as `live` events and holds the ones in progress (`openItems`): see `OpenItems`. The
 * earlier form, which stored those events, is what older releases wrote; only the migration
 * reads it.
 *
 * Only a channel it saw open is written: a node restored from a stored conversation that ended
 * already has its channel in the store, from the process that lived it, and is not written again.
 * A node a reopened conversation goes on with is put back under its own id and goes on with its
 * own channel after its newest entry (`startAgent`, `resumedAgents`); one put back under its id
 * with no stored channel to go on from is refused, and one with no stored id (a main agent that
 * ended with its conversation) begins a channel of its own under its new id. A node of a kind an
 * extension adds has a channel of its own
 * (`followExtensionNode`): `opened`, the entries the extension wrote, then `closed`.
 *
 * A write that fails leaves its channel as it was: it takes no more entries, so a log is never read
 * as whole with an entry missing, and a channel with no `closed` entry is closed as `lost` when the
 * conversation is reopened (`closeLost`). The first failure is told to `onFailure`; the run goes on.
 */
export class NodeChannelWriter {
  readonly #begun = new Map<string, Begun>();
  /** Channels whose node ended and whose `closed` entry is not stored yet: still being written. */
  readonly #closing = new Map<string, Begun>();
  /**
   * Agents that ended and whose `closed` entry waits for the `done` of the run that ended them: the
   * loop ends a run's session just before it sends the run's last event, in the same step, so the
   * close is held until that event is stored, and for no longer than the step.
   */
  readonly #ending = new Map<string, { state: Begun & { kind: 'sequence' }; node: NodeRecord }>();
  readonly #followers = new ChannelFollowers();
  /** The items in progress on each agent channel, and what is told live of them. */
  readonly #items = new OpenItems(({ channel, event }) => {
    this.#followers.tell({ channel, event: { type: 'live', event } });
  });
  /** Every write, one after another. */
  readonly #writes: ChannelWrites;
  /**
   * What a reopen went on with: the stored agent channels, what the stored tree held of them and
   * the nodes put back under their stored id, one of which with no channel read is refused
   * (`resumedStartOf`) and never opened again.
   */
  readonly #resume: ResumeSources;
  /** The channels of the nodes of an extension's kind. */
  readonly #extensions: ExtensionNodeChannels;
  /** Set by `stop`: the conversation closed and its followers were told nothing more will come. */
  #stopped = false;

  /** `restored` is `NodeRegistry.restoredIds()`; a writer of a new conversation has none. */
  constructor(params: { storage: NodeChannelStorage; restored?: ReadonlySet<NodeId> }) {
    const { storage } = params;

    this.#resume = resumeSourcesOf({ storage, restored: params.restored });
    this.#writes = new ChannelWrites({
      storage,
      followers: this.#followers,
      listener: {
        onBroken: (channel) => {
          this.#items.drop(channel);
        },
        onClosed: (channel) => {
          this.#closing.delete(channel);
        },
      },
    });
    this.#extensions = new ExtensionNodeChannels({
      begun: this.#begun,
      closing: this.#closing,
      writes: this.#writes,
      parentOf: (node) => this.#parentOf(node),
    });
  }

  /**
   * Starts storing a conversation's node channels, from what its registries do from now on. Call
   * it once, right after the registries are made: the nodes they already hold (the main agent, and
   * the ones a reopened conversation restored) are looked at now, and only the ones still open
   * begin a channel. An agent's changes come from the node registry, a command's or a service's
   * from the task registry, which holds what the node registry does not: the command, its exit code
   * and the size of its output. Its nodes are in `tasks.nodes`, the same registry when the tasks
   * are built on the sessions' nodes, which is what `createHarness` does. `run` (the sessions) is
   * where what the loop makes comes from, in the order it was published: the events from now on are
   * heard on their agent's channel, and the ones that stay events are stored; the items are stored
   * on their agent's channel and sent live.
   */
  static attach(params: {
    nodes: NodeRegistry;
    tasks: TaskRegistry;
    storage: NodeChannelStorage;
    run: RunSource;
  }): NodeChannelWriter {
    const { nodes, tasks, storage, run } = params;
    const writer = new NodeChannelWriter({ storage, restored: nodes.restoredIds() });

    followSources({ writer, nodes, tasks, run });

    return writer;
  }

  /**
   * Closes, as `lost`, the node channels a stopped server left in the store with no `closed` entry
   * (`closeLostChannels`), except those in `keep`, the agents the conversation goes on with. Call it
   * when a conversation is reopened, before its own nodes exist.
   */
  static async closeLost(params: {
    store: Pick<ConversationStore, 'channel' | 'channels'>;
    id: ConversationId;
    at: number;
    /** The conversation's write order, which stamps each `closed` entry (`ConversationOrder.readStored`). */
    order: ConversationOrder;
    keep?: ReadonlySet<string> | undefined;
  }): Promise<LostChannels> {
    return closeLostChannels(params);
  }

  /**
   * Where the channels of the agents `nodes` stand, for `NodeChannelStorage.resumedAgents`
   * (`readStoredAgentChannels`). Call it once the stored agent channels are in the item form.
   */
  static readStoredAgents(params: {
    store: Pick<ConversationStore, 'channel'>;
    id: ConversationId;
    nodes: Iterable<NodeId>;
  }): Promise<Map<NodeId, ResumedAgentChannel>> {
    return readStoredAgentChannels(params);
  }

  /** The first failed write, if any. The channel it was for takes no more entries. */
  get failure(): StoreError | undefined {
    return this.#writes.failure;
  }

  /**
   * Resolves once every entry told so far has been written, or its write has failed, and the
   * live deltas still waiting out their window have been told.
   */
  flush(): Promise<void> {
    for (const channel of [...this.#ending.keys()]) this.#writeClose(channel);

    this.#items.flushAll();

    return this.#writes.settled();
  }

  /**
   * Stops serving the channels, for a conversation that was closed: what was told is written, then
   * the followers of every channel are told it was stopped (`stopped`: nothing more will come, and
   * nothing failed; a channel whose write failed told its followers `failed` when it did).
   * `writing` is false from then on. The channels are not closed: a kept conversation goes on with
   * its agents when it is reopened. Safe to repeat.
   */
  async stop(): Promise<void> {
    await this.flush();

    if (this.#stopped) return;

    this.#stopped = true;
    this.#followers.tellAll({ type: 'stopped' });
  }

  /**
   * Calls `listener` for each entry of `channel` the store takes from now on, with its place in the
   * channel's log, and once if the channel fails. Nothing of what was stored before is told: that
   * is the store's, and `ordinal` lets a reader of it join the two with no gap and no repeat (read
   * the store after following, and skip the entries it already held). Only a channel this writer
   * writes is told of; one a stopped server left is read from the store. Returns the stop.
   */
  follow(params: { channel: string; listener: (event: ChannelEvent) => void }): () => void {
    return this.#followers.follow(params);
  }

  /**
   * Whether this writer may still write `channel`: it began it, no write of it has failed, and its
   * node has not ended or its `closed` entry is still waiting to be stored, and the writer was not
   * stopped. A channel with no `closed` entry that it does not write is left as it is: nothing more
   * will come on it.
   */
  writing(channel: string): boolean {
    const state = this.#begun.get(channel) ?? this.#closing.get(channel);

    return !this.#stopped && state !== undefined && !state.broken;
  }

  /** An entry of the registry's tree. Only an agent's is stored on a channel of its own here. */
  followAgent(entry: NodeEntry): void {
    const { node } = entry;

    if (node.kind !== 'agent') return;

    if (entry.type === 'opened') this.startAgent(node);
    else if (entry.type === 'updated') this.#updateAgent(node);
    else this.#closeAgent(node);
  }

  /**
   * An entry of a node of an extension's kind, from the registry's tree (`opened`, `closed`) or from
   * the node's own channel (`entry`): its channel begins with the node as it is, takes the entries
   * the extension wrote, and closes with the node's state (`ExtensionNodeChannels`).
   */
  followExtensionNode(entry: NodeEntry): void {
    this.#extensions.follow(entry);
  }

  /**
   * What the loop of the session whose node is `channel` made (a record of the run feed), in the
   * order it was published: an event (`#hearEvent`) or an item event (`#hearItem`). Events and
   * items arrive through this one path, so what depends on their order (an item that completes
   * before `done`, the live deltas told before an event) is the order the loop made them in.
   */
  hear(params: { channel: string; record: FeedRecord }): void {
    const { channel, record } = params;

    if ('item' in record) this.#hearItem({ channel, record });
    else this.#hearEvent({ channel, record });
  }

  /**
   * A loop event, for the agent whose channel is `channel` (the node of the session it is about),
   * stored on that channel as an `event` entry, in the order it came, except the ones the items
   * replace (`isReplacedByItem`). The two that are the conversation's (`isTreeOnlyEvent`) are not
   * stored here, and neither is an event of a node with no channel this writer writes, or whose
   * channel is closed. An agent that just ended still takes the run's `done`, which the loop sends
   * right after ending the session, and that event is what its `closed` entry comes after.
   */
  #hearEvent(params: { channel: string; record: EventRecord }): void {
    const { channel, record } = params;
    const state = this.#sequenceState(channel);

    if (isTreeOnlyEvent(record.event.type) || !state) return;

    const { event, at, messageId } = record;

    // The items say what these did: the channel stores them as `item` entries.
    if (isReplacedByItem(event.type)) return;

    this.#items.flush(channel);
    this.#writeEvent({ channel, state, event, at, messageId });

    if (event.type !== 'done') return;

    // The loop completes every item before `done`: what is still open is a bug of a caller.
    this.#items.drop(channel);
    this.#writeClose(channel);
  }

  /**
   * An item event of the loop, for the agent whose channel is `channel`: sent live, coalesced, and
   * held while it is open (`OpenItems`), and, once it completes, stored as one `item` entry with
   * the originating `messageId` where there was one (after the live window was told, so the order
   * is the order things were told in). It runs inside the
   * registry's publish and has no throwing path for an item the loop makes (the registry rethrows
   * a listener's error on its own, as an uncaught one). An item of a node with no channel this
   * writer writes, or one that failed, is ignored, and so is one of a node that ended once its
   * `closed` entry is written; an agent that just ended still takes an item that completes before
   * the run's `done` (a tool interrupted by the end), as `#hearEvent` takes the event, but tells
   * nothing live of it. `at` is the record's, stamped when the registry was told.
   */
  #hearItem(params: { channel: string; record: ItemRecord }): void {
    const { channel, record } = params;
    const { item: event, at, messageId } = record;
    const state = this.#sequenceState(channel);

    if (!state || state.broken) return;

    // An agent that just ended tells nothing live (its open items were dropped), but an item that
    // completes before its `done` is stored, before the `closed` entry.
    if (this.#begun.has(channel)) this.#items.hear({ channel, event });

    if (event.type !== 'item_completed') return;

    const { item } = event;

    queueNextEntry({
      writes: this.#writes,
      channel,
      state,
      build: (cursor) => itemEntry({ channel, cursor, at, item, messageId }),
    });
  }

  /**
   * What a subscriber that starts now is told of the items in progress on `channel`, in the order
   * they started: each one's `item_started` and, for a message with text, one `item_delta` at
   * offset 0 with all the text so far, the part still waiting in its window included. Empty for a
   * channel with nothing open. Take it at once, as it stands: what is told
   * live after it is not in it.
   */
  openItems(channel: string): ItemEvent[] {
    return this.#items.snapshot(channel);
  }

  /**
   * A run of agent `node` starts: its channel gets a `run_started` entry, in order with the
   * entries before it. Live deltas waiting in their window are told first. Call it before any
   * event of the run reaches `hear`. A node with no channel this writer writes, or whose
   * channel has ended or failed, takes nothing.
   */
  noteRunStarted(params: {
    node: NodeId;
    cause: RunStartCause;
    messageId: MessageId;
    text?: string | undefined;
    /** The references the prompt carried, when it had files. */
    attachments?: readonly StoredAttachment[] | undefined;
  }): void {
    const { node, ...start } = params;
    const state = this.#begun.get(node);

    if (state?.kind !== 'sequence' || state.broken) return;

    this.#items.flush(node);
    this.#writes.write({
      state,
      entry: runStartedEntry({
        ...start,
        channel: node,
        cursor: sequenceCursor(state.next),
        at: now(),
      }),
    });
    state.next += 1;
  }

  /** The state of an agent's channel that still takes entries: one that is open, or has just ended. */
  #sequenceState(channel: string): (Begun & { kind: 'sequence' }) | undefined {
    const state = this.#begun.get(channel) ?? this.#ending.get(channel)?.state;

    return state?.kind === 'sequence' ? state : undefined;
  }

  /**
   * Begins the channel of agent `node`, as it is now: a node that is open and has none yet. A
   * node that already ended is not begun, and neither is one of another kind.
   */
  startAgent(node: NodeRecord): void {
    if (node.kind !== 'agent' || !isOpenState(node.state) || this.#begun.has(node.id)) return;

    const resumed = resumedStartOf({ node, sources: this.#resume });

    if (resumed) {
      // No `opened` entry: the channel is in the store, and goes on after its newest entry.
      this.#begun.set(node.id, resumed.state);
      if (resumed.failure) this.#writes.fail(resumed.failure);
      else if (resumed.changed) this.#updateAgent(node);

      return;
    }

    const parent = this.#parentOf(node);

    if (!parent) return;

    const state: Begun = { kind: 'sequence', next: 1, broken: false, written: 0 };

    this.#begun.set(node.id, state);
    this.#writes.write({ state, parent, entry: openedAgentEntry({ node, at: now() }) });
  }

  /** A command or a service started: its channel begins, with the command from its `task`. */
  openWork(params: { node: NodeRecord; task: TaskInfo }): void {
    const { node, task } = params;

    if ((node.kind !== 'command' && node.kind !== 'service') || this.#begun.has(node.id)) return;

    const parent = this.#parentOf(node);

    if (!parent) return;

    const state: Begun = { kind: 'bytes', offset: 0, broken: false, written: 0 };

    this.#begun.set(node.id, state);
    this.#writes.write({ state, parent, entry: openedWorkEntry({ node, task, at: now() }) });
  }

  /**
   * A command or a service ended: its channel closes with its state, exit code and error, at the
   * size its output reached (the output store holds the bytes; a channel's offset never goes back).
   */
  closeWork(params: { node: NodeRecord; task: TaskInfo }): void {
    const { node, task } = params;
    const state = this.#begun.get(node.id);

    if (state?.kind !== 'bytes') return;

    const cursor = byteCursor(Math.max(state.offset, task.outputLog?.bytes ?? 0));

    this.#begun.delete(node.id);
    this.#closing.set(node.id, state);
    this.#writes.write({ state, entry: closedEntry({ node, at: now(), cursor, task }) });
  }

  #updateAgent(node: NodeRecord): void {
    const state = this.#begun.get(node.id);

    if (state?.kind !== 'sequence' || !isOpenState(node.state)) return;

    this.#items.flush(node.id);
    this.#writes.write({ state, entry: updatedEntry({ node, at: now(), position: state.next }) });
    state.next += 1;
  }

  /** Queues the `event` entry (or the marker for one too large) for the channel's next place. */
  #writeEvent(params: {
    channel: string;
    state: Begun & { kind: 'sequence' };
    event: EntryEvent;
    at: number;
    messageId: MessageId | undefined;
  }): void {
    const { state, ...entry } = params;

    queueNextEntry({
      writes: this.#writes,
      channel: entry.channel,
      state,
      build: (cursor) => eventEntry({ ...entry, cursor }),
    });
  }

  /** The node ended: its `closed` entry waits for the run's `done` (`#ending`), or the end of this step. */
  #closeAgent(node: NodeRecord): void {
    const state = this.#begun.get(node.id);

    if (state?.kind !== 'sequence') return;

    this.#items.drop(node.id);
    this.#begun.delete(node.id);
    this.#closing.set(node.id, state);
    this.#ending.set(node.id, { state, node });
    queueMicrotask(() => {
      this.#writeClose(node.id);
    });
  }

  /** Tells the deltas waiting for `channel`, then stores its `closed` entry: what an ended agent's channel ends with. */
  #writeClose(channel: string): void {
    const ending = this.#ending.get(channel);

    if (!ending) return;

    const { state, node } = ending;

    this.#items.flush(channel);
    this.#ending.delete(channel);
    this.#writes.write({
      state,
      entry: closedEntry({ node, at: now(), cursor: sequenceCursor(state.next) }),
    });
  }

  /**
   * The parent of `node`, for a node another started: its channel's state, which the child's
   * `opened` entry links to once it is written. `{}` for a node with no parent. A parent with no
   * channel cannot be linked to, which the child's `opened` entry needs, so the child is not stored
   * and the failure is told: it is a registry that did not tell the writer of the parent.
   */
  #parentOf(node: NodeRecord): { channel?: string; state?: Begun } | undefined {
    if (node.parent === undefined) return {};

    const state = this.#begun.get(node.parent);

    if (!state) {
      this.#writes.fail(parentMissing(node));

      return undefined;
    }

    return { channel: node.parent, state };
  }
}
