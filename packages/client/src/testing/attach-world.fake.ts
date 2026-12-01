import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import { attachChannels } from '../attach/attach-channels.helper.js';
import type { Attached, AttachedEntry, AttachedEvent } from '../attach/attach.types.js';
import {
  agentItem,
  agentNode,
  agentOpened,
  agentUpdated,
  endedAs,
  liveMessageDelta,
  liveMessageStarted,
  replayedAt,
  stamped,
  treeEntry,
  treeSnapshot,
} from './frames.fake.js';
import { served } from './subscription-server.fake.js';
import type { FakeRefusal, SentFrames, ServedSubscription } from './testing.types.js';

/** Test-only: the conversation every attach test reads. */
const ATTACH_ID = conversationIdSchema.parse('00000000-0000-4000-8000-0000000000ab');

/** The id of the main agent's item that is still open (`mainLiveStarted`'s). */
const OPEN_ITEM_ID = '00000000-0000-4000-8000-0000000000cd';

/** The id of the main agent's item that its channel stores as completed (`mainItemDone`). */
const DONE_ITEM_ID = '00000000-0000-4000-8000-0000000000d1';

/** Test-only: a live frame of the main agent: a message of it started. */
export const mainLiveStarted = () => liveMessageStarted({ name: 'main', itemId: OPEN_ITEM_ID });

/** Test-only: a live frame of the main agent's open item: its text grew by a word. */
export const openItemDelta = () =>
  liveMessageDelta({ name: 'main', itemId: OPEN_ITEM_ID, offset: 0, text: 'He' });

/** Test-only: a live frame of the item that `mainItemDone` completes: its text grew by a word. */
export const doneItemDelta = () =>
  liveMessageDelta({ name: 'main', itemId: DONE_ITEM_ID, offset: 0, text: 'He' });

/** Test-only: the main agent's entry `n`: its message `DONE_ITEM_ID`, completed, stamped `order`. */
export const mainItemDone = (params: { n: number; order: number }) =>
  stamped({
    entry: agentItem({
      name: 'main',
      n: params.n,
      item: { kind: 'message', id: DONE_ITEM_ID, text: 'Hello', reason: 'completed' },
    }),
    order: params.order,
  });

/** Test-only: the main agent's node as the tree holds it while it runs. */
export const MAIN_NODE = agentNode({ id: 'main', state: 'running' });

/** Test-only: what the first request of an attach reads: the tree with one main agent. */
export const MAIN_SNAPSHOT: SentFrames = [treeSnapshot({ n: 3, nodes: [MAIN_NODE] })];

/** Test-only: the tree channel's opening, with no stamp (stored before stamping existed). */
export const TREE_OPENED = treeEntry({ n: 0, type: 'opened' });

/** Test-only: the tree channel's entry `n` that opens the main agent, stamped `order`. */
export const mainNodeOpened = (params: { n: number; order: number }) =>
  stamped({
    entry: treeEntry({ n: params.n, type: 'node_opened', fields: { node: MAIN_NODE } }),
    order: params.order,
  });

/** Test-only: an entry of the tree channel that changes nothing in the tree, stamped `order`. */
export const treeNotice = (params: { n: number; order: number }) =>
  stamped({
    entry: treeEntry({ n: params.n, type: 'storage_failed', fields: { error: 'disk' } }),
    order: params.order,
  });

/** Test-only: the main agent's entry `n`, stamped `order`. */
export const mainUpdated = (params: { n: number; order: number }) =>
  stamped({ entry: agentUpdated({ name: 'main', n: params.n }), order: params.order });

/** Test-only: the main agent's opening, with no stamp. */
export const MAIN_OPENED = agentOpened('main');

/** Test-only: the end of the tree channel and of the main agent's, which end the live frames. */
export const BOTH_ENDED: SentFrames = [
  endedAs({ name: 'tree', reason: 'completed' }),
  endedAs({ name: 'main', reason: 'completed' }),
];

/** Test-only: the markers that end the replay of the tree and of the main agent at the cursors given. */
export const markers = (params: { tree: string; main: string }): SentFrames => [
  replayedAt({ name: 'tree', cursor: params.tree }),
  replayedAt({ name: 'main', cursor: params.main }),
];

/** Test-only: an entry as a test reads it: its channel and cursor. */
export const briefEntry = ({ entry }: AttachedEntry) => `${entry.channel}:${entry.cursor}`;

/** Test-only: an event of `live` as a test reads it. */
export function briefEvent(event: AttachedEvent): string {
  if (event.kind === 'entry') return `entry ${briefEntry(event)}`;

  if (event.kind === 'end') return `end ${event.frame.channel}`;

  return `live ${event.frame.event.type}`;
}

/** Test-only: every event of `live`, to its end. */
export async function drained(live: AsyncGenerator<AttachedEvent>): Promise<AttachedEvent[]> {
  const events: AttachedEvent[] = [];

  for await (const event of live) events.push(event);

  return events;
}

/**
 * Test-only: attaches to a backend that answers the requests of `connections` in turn (the first
 * is the tree snapshot) and answers the result with what each request asked for.
 */
export async function attachedTo(params: {
  connections: (SentFrames | FakeRefusal)[];
  signal?: AbortSignal;
}): Promise<{ attached: Attached; asked: ServedSubscription['asked'] }> {
  const world = served({ connections: params.connections });

  return { attached: await attachedVia({ world, signal: params.signal }), asked: world.asked };
}

/** Test-only: attaches through `world`, for a test that looks at what a failed attach asked. */
export function attachedVia(params: {
  world: ServedSubscription;
  signal?: AbortSignal | undefined;
}): Promise<Attached> {
  return attachChannels({
    client: params.world.client,
    id: ATTACH_ID,
    signal: params.signal ?? new AbortController().signal,
  });
}
