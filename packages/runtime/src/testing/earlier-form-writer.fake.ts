import { now } from '@sheavly/core/clock/clock.helper';
import type { ChannelEntry, ConversationStore } from '@sheavly/core/store/store.types';
import { MAX_OMITTED_CALL_CHARS } from '@sheavly/protocol/channel/channel.constants';
import type { EntryEvent } from '@sheavly/protocol/event/event.types';
import type { MessageId } from '@sheavly/protocol/message/message.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { TaskInfo } from '@sheavly/protocol/task/task.types';
import {
  byteCursor,
  closedEntry,
  eventEntry,
  head,
  isTreeOnlyEvent,
  openedAgentEntry,
  openedWorkEntry,
  sequenceCursor,
  updatedEntry,
} from '../nodes/node-channel-entries.utils.js';
import type { NodeRegistry } from '../nodes/node-registry.service.js';
import type { EventSource, NodeEntry, NodeRecord } from '../nodes/nodes.types.js';
import { isOpenState } from '../nodes/nodes.utils.js';
import type { TaskRegistry } from '../tasks/tasks.service.js';

/** Streamed text of one channel not stored yet: the deltas so far, as one `text_delta` entry. */
type Merging = {
  event: Extract<EntryEvent, { type: 'text_delta' }>;
  at: number;
  messageId: MessageId | undefined;
  lastSeq: number;
};

/**
 * The call a stub of an event too large to store names (`tool_call_started`, `tool_result`,
 * `task_running`): its id and its tool name cut to `MAX_OMITTED_CALL_CHARS`; none for an id that
 * is empty, over that length or not well formed.
 */
function omittedCallOf(event: EntryEvent) {
  if (
    event.type !== 'tool_call_started' &&
    event.type !== 'tool_result' &&
    event.type !== 'task_running'
  ) {
    return undefined;
  }

  const { id, name } = event.call;

  if (id.length === 0 || id.length > MAX_OMITTED_CALL_CHARS || !id.isWellFormed()) {
    return undefined;
  }

  return { id, name: head({ text: name, length: MAX_OMITTED_CALL_CHARS }) };
}

/**
 * Test-only: writes a conversation's node channels as the releases before the item form did, so a
 * migration test has a realistic old log to read. An agent's channel is `opened` (no `format`),
 * `updated` and `closed`, with one `event` entry for each loop event, the ones the items replace
 * included (the `text_delta` events of one message that follow each other are one entry with
 * `lastSeq`; an event too large to store is an `event_omitted` stub that names its call). A
 * command's or a service's channel opens and closes in bytes. A child's `opened` names the newest
 * entry its parent's channel held, and entries are appended in the order told.
 */
export class EarlierFormWriter {
  readonly #store: Pick<ConversationStore, 'channel'>;
  readonly #id: ConversationId;
  /** The next position of each agent channel that is open. */
  readonly #next = new Map<string, number>();
  /** The cursor of the newest entry of each channel. */
  readonly #newest = new Map<string, string>();
  readonly #merging = new Map<string, Merging>();
  #written: Promise<void> = Promise.resolve();

  constructor(params: { store: Pick<ConversationStore, 'channel'>; id: ConversationId }) {
    this.#store = params.store;
    this.#id = params.id;
  }

  /**
   * Stores what the registries do from now on, and the agents they hold already: `nodes` (agents),
   * `tasks` (commands and services) and `events` (the loop's events, by the node of the session).
   */
  attach(params: { nodes: NodeRegistry; tasks: TaskRegistry; events: EventSource }): void {
    const { nodes, tasks, events } = params;

    for (const node of nodes.list()) this.#openAgent(node);

    nodes.tree.follow((entry) => {
      this.#followAgent(entry);
    }, 'now');
    tasks.observe(({ update, nodeId }) => {
      const node = tasks.nodes.get(nodeId);

      if (!node) return;

      if (update.type === 'task_started') this.#openWork({ node, task: update.task });
      else this.#closeWork({ node, task: update.task });
    });
    events.subscribeEntries((entry) => {
      const channel = events.nodeIdOf(entry.sessionId);

      if (channel === undefined || entry.kind !== 'event') return;

      this.#hearEvent({ channel, event: entry.event, at: entry.at, messageId: entry.messageId });
    });
  }

  /** Resolves once everything told so far is stored; text still merging is stored first. */
  flush(): Promise<void> {
    for (const channel of [...this.#merging.keys()]) this.#storeText(channel);

    return this.#written;
  }

  #followAgent(entry: NodeEntry): void {
    const { node } = entry;

    if (node.kind !== 'agent') return;

    if (entry.type === 'opened') this.#openAgent(node);
    else if (entry.type === 'updated') this.#updateAgent(node);
    else this.#closeAgent(node);
  }

  #openAgent(node: NodeRecord): void {
    if (node.kind !== 'agent' || !isOpenState(node.state) || this.#next.has(node.id)) return;

    // The earlier form named no format.
    const { format: _format, ...opened } = openedAgentEntry({ node, at: now() });

    this.#next.set(node.id, 1);
    this.#append({ entry: opened, parent: node.parent });
  }

  #updateAgent(node: NodeRecord): void {
    const next = this.#next.get(node.id);

    if (next === undefined || !isOpenState(node.state)) return;

    this.#storeText(node.id);
    this.#append({ entry: updatedEntry({ node, at: now(), position: next }) });
    this.#next.set(node.id, next + 1);
  }

  #closeAgent(node: NodeRecord): void {
    const next = this.#next.get(node.id);

    if (next === undefined) return;

    this.#storeText(node.id);
    this.#next.delete(node.id);
    this.#append({ entry: closedEntry({ node, at: now(), cursor: sequenceCursor(next) }) });
  }

  #openWork(params: { node: NodeRecord; task: TaskInfo }): void {
    const { node, task } = params;

    if (node.kind !== 'command' && node.kind !== 'service') return;

    this.#append({ entry: openedWorkEntry({ node, task, at: now() }), parent: node.parent });
  }

  #closeWork(params: { node: NodeRecord; task: TaskInfo }): void {
    const { node, task } = params;
    const cursor = byteCursor(task.outputLog?.bytes ?? 0);

    this.#append({ entry: closedEntry({ node, at: now(), cursor, task }) });
  }

  #hearEvent(params: {
    channel: string;
    event: EntryEvent;
    at: number;
    messageId: MessageId | undefined;
  }): void {
    const { channel, event, at, messageId } = params;

    if (!this.#next.has(channel) || isTreeOnlyEvent(event.type)) return;

    if (event.type !== 'text_delta') {
      this.#storeText(channel);
      this.#appendEvent({ channel, event, at, messageId });

      return;
    }

    const held = this.#merging.get(channel);

    if (held && held.messageId === messageId) {
      held.event = { ...held.event, text: held.event.text + event.text };
      held.lastSeq = event.seq;

      return;
    }

    this.#storeText(channel);
    this.#merging.set(channel, { event, at, messageId, lastSeq: event.seq });
  }

  /** Stores the text `channel` holds, as one entry with the `seq` of the last delta it merged. */
  #storeText(channel: string): void {
    const held = this.#merging.get(channel);

    if (!held) return;

    this.#merging.delete(channel);
    this.#appendEvent({
      channel,
      event: held.event,
      at: held.at,
      messageId: held.messageId,
      ...(held.lastSeq > held.event.seq && { lastSeq: held.lastSeq }),
    });
  }

  #appendEvent(params: {
    channel: string;
    event: EntryEvent;
    at: number;
    messageId: MessageId | undefined;
    lastSeq?: number;
  }): void {
    const { channel, event, at, messageId, lastSeq } = params;
    const next = this.#next.get(channel);

    if (next === undefined) return;

    const stored = eventEntry({ channel, cursor: sequenceCursor(next), at, event, messageId });
    const call = omittedCallOf(event);

    this.#next.set(channel, next + 1);
    this.#append({
      entry:
        stored.type === 'event_omitted'
          ? { ...stored, ...(call && { call }) }
          : { ...stored, ...(lastSeq !== undefined && { lastSeq }) },
    });
  }

  /** Queues `entry`; a child's (`parent`) names the newest entry its parent's channel holds. */
  #append(params: { entry: ChannelEntry; parent?: string | undefined }): void {
    const { entry, parent } = params;

    if (parent !== undefined) this.#storeText(parent);

    const cursor = parent === undefined ? undefined : this.#newest.get(parent);

    if (parent !== undefined && cursor === undefined) {
      throw new Error(`The channel of ${parent} holds nothing to link a child to`);
    }

    const stored = {
      ...entry,
      ...(parent !== undefined &&
        cursor !== undefined && { spawnedAt: { channel: parent, cursor } }),
    };

    this.#newest.set(entry.channel, entry.cursor);
    this.#written = this.#written.then(() =>
      this.#store.channel({ id: this.#id, channel: entry.channel }).append(stored),
    );
  }
}
