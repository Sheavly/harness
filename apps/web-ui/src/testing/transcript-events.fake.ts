import type { AttachedEntry } from '@sheavly/client/attach/attach.types';
import { channelEntrySchema } from '@sheavly/protocol/channel/channel.validator';
import { liveFrameSchema } from '@sheavly/protocol/subscription/subscription.validator';
import type { LiveFrame } from '@sheavly/protocol/subscription/subscription.types';
import type { TreeView } from '@sheavly/protocol/tree/tree.types';
import { emptyTree } from '@sheavly/protocol/tree/tree.utils';
import { treeChannelEntrySchema, treeSnapshotSchema } from '@sheavly/protocol/tree/tree.validator';
import type { PresentedView } from '@sheavly/ui-runtime/presenters/presenters.types';
import type {
  PresentedPlacement,
  Scheduler,
  ViewSink,
} from '../conversation/conversation.types.js';

/**
 * Test-only: what a conversation says as it happens, each parsed with the contract's schema so a
 * test cannot send what the server could not: an agent's item entry, a tree entry, a live frame and
 * the tree around them. Ids are made from a number, so a test names what it means.
 */

/** A lowercase UUID made from `n`: an item's or a message's id. */
export const uuidOf = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** The tree of nodes (not yet parsed) and the approvals that wait. */
export function treeOf(params: {
  nodes?: object[];
  approvals?: { node: string; request: object }[];
}): TreeView {
  const { nodes = [], approvals = [] } = params;
  const snapshot = treeSnapshotSchema.parse({
    channel: 'tree',
    cursor: 's1',
    at: 1,
    type: 'snapshot',
    nodes,
    approvals,
  });

  return { nodes: snapshot.nodes, approvals: snapshot.approvals };
}

/** The main agent node of a conversation, idle or running. */
export const mainAgent = (state: 'idle' | 'running') => ({
  kind: 'agent',
  id: 'main',
  title: 'main',
  state,
  startedAt: 1,
});

/** A command node a tool call started. */
export const commandNode = (params: {
  id: string;
  spawnedBy: string;
  state?: 'running' | 'completed' | 'failed' | 'cancelled';
}) => ({
  kind: 'command',
  id: params.id,
  parent: 'main',
  title: params.id,
  state: params.state ?? 'running',
  startedAt: 2,
  ...(params.state !== undefined && params.state !== 'running' && { endedAt: 3 }),
  spawnedBy: params.spawnedBy,
  command: 'npm test',
  description: 'the tests',
  output: '',
});

/** A completed item of the main agent's channel, as entry `n` stamped `order`. */
export function itemEntry(params: {
  n: number;
  order?: number;
  item: object;
  tree?: TreeView;
}): AttachedEntry {
  const { n, order = n, item, tree = emptyTree() } = params;
  const entry = channelEntrySchema.parse({
    channel: 'main',
    cursor: `s${String(n)}`,
    at: order,
    order,
    type: 'item',
    item,
  });

  return { entry, before: tree, after: tree };
}

/** Where a run of the main agent starts, as its channel's entry `n`: a prompt's. */
export function runStarted(n: number): AttachedEntry {
  const entry = channelEntrySchema.parse({
    channel: 'main',
    cursor: `s${String(n)}`,
    at: n,
    order: n,
    type: 'run_started',
    cause: 'prompt',
    messageId: uuidOf(n),
    text: 'a prompt',
  });

  return { entry, before: emptyTree(), after: emptyTree() };
}

/** The end of that run, as its channel's entry `n`. */
export function runDone(n: number): AttachedEntry {
  const session = { id: uuidOf(900), rootId: uuidOf(900), depth: 1 };
  const entry = channelEntrySchema.parse({
    channel: 'main',
    cursor: `s${String(n)}`,
    at: n,
    order: n,
    type: 'event',
    event: { seq: 0, type: 'done', reason: 'completed', session },
  });

  return { entry, before: emptyTree(), after: emptyTree() };
}

/** An entry of the tree channel, as entry `n` stamped `order`, with the tree before and after it. */
export function treeEntryOf(params: {
  n: number;
  order?: number;
  type: string;
  fields?: object;
  before?: TreeView;
  after?: TreeView;
}): AttachedEntry {
  const { n, order = n, type, fields, before = emptyTree(), after = before } = params;
  const entry = treeChannelEntrySchema.parse({
    channel: 'tree',
    cursor: `s${String(n)}`,
    at: order,
    order,
    type,
    ...fields,
  });

  return { entry, before, after };
}

/** What a reply of the main agent says as it happens: it started. */
export const replyStarted = (itemId: string): LiveFrame =>
  liveFrameSchema.parse({
    type: 'live',
    channel: 'main',
    event: { type: 'item_started', itemId, kind: 'message' },
  });

/** What a reply says as it happens: its text grew by `text` after `offset` units. */
export const replyGrew = (params: { itemId: string; offset: number; text: string }): LiveFrame =>
  liveFrameSchema.parse({
    type: 'live',
    channel: 'main',
    event: { type: 'item_delta', ...params },
  });

/** What a tool call says as it happens: it started. */
export const callStarted = (params: { itemId: string; callId: string; name: string }): LiveFrame =>
  liveFrameSchema.parse({
    type: 'live',
    channel: 'main',
    event: {
      type: 'item_started',
      itemId: params.itemId,
      kind: 'tool_call',
      callId: params.callId,
      name: params.name,
      description: 'a call',
      turn: 1,
    },
  });

/** A sink that writes down every view placed and every key withdrawn, in order. */
export function recordingSink() {
  const placed: PresentedPlacement[] = [];
  const withdrawn: string[] = [];
  const sink: ViewSink = {
    place: (view) => placed.push(view),
    withdraw: ({ key }) => withdrawn.push(key),
  };

  return {
    sink,
    placed,
    withdrawn,
    /** The views placed under `key`, oldest first. */
    of: (key: string) => placed.filter(({ view }) => view.key === key),
    /** The view placed under `key` at `index` (the newest by default); a test that names none fails. */
    view: (key: string, index = -1): PresentedView => {
      const found = placed.filter(({ view }) => view.key === key).at(index);

      if (!found) throw new TypeError('no view was placed under that key');

      return found.view;
    },
  };
}

/** A scheduler the test runs by hand: `runAll()` is the timer firing, and `waiting()` says one is set. */
export function manualScheduler(): {
  schedule: Scheduler;
  runAll: () => void;
  waiting: () => number;
} {
  const queue: (() => void)[] = [];

  return {
    schedule: (run) => queue.push(run),
    runAll: () => {
      for (const run of queue.splice(0)) run();
    },
    waiting: () => queue.length,
  };
}
