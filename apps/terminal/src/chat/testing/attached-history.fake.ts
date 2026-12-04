import { attachChannels } from '@sheavly/client/attach/attach-channels.helper';
import {
  agentEvent,
  agentOpened,
  agentRunStarted,
  approvalRequest,
  endedAs,
  replayedAt,
  stamped,
  treeEntry,
  treeSnapshot,
} from '@sheavly/client/testing/frames.fake';
import { served } from '@sheavly/client/testing/subscription-server.fake';
import type { SentFrames } from '@sheavly/client/testing/testing.types';
import { entryEventSchema } from '@sheavly/protocol/event/event.validator';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import type { RemoteConversation } from '../../client/conversation.service.js';
import type { ChatItem } from '../../transcript/transcript.types.js';
import type { HistoryRow } from '../../testing/testing.types.js';
import { MAIN_AGENT, childNode } from '../../testing/tree-feed.fake.js';
import { feedItems, messageIdOf } from './feed-items.fake.js';

const FIRST = messageIdOf(1);
const REFUSED = messageIdOf(2);
const CALL = 'call_1';
const items = feedItems();

/** An event of the main agent as the wire carries it, and the item the live feed makes of it. */
function mainEvent(params: { order: number; n: number; event: object }): HistoryRow {
  const { order, n, event } = params;

  return {
    order,
    channel: 'main',
    n,
    frame: stamped({ entry: agentEvent({ name: 'main', n, event }), order }),
    items: [{ type: 'event', event: entryEventSchema.parse(event) }],
  };
}

/** An entry of the tree channel, stamped, and the items the live feed makes of it. */
function treeRow(params: {
  order: number;
  n: number;
  type: string;
  fields: object;
  items?: ChatItem[];
}): HistoryRow {
  const { order, n, type, fields, items: told = [] } = params;

  return {
    order,
    channel: 'tree',
    n,
    frame: stamped({ entry: treeEntry({ n, type, fields }), order }),
    items: told,
  };
}

const MAIN_SESSION = { id: 'main', rootId: 'main', depth: 1 };
const TOOL_CALL = { id: CALL, name: 'start_agent', input: {} };

/**
 * Test-only: one conversation's history across the tree and the main agent's channel, in the order
 * it happened: a prompt, a reply, a sub-agent started by a tool call (its node is opened before
 * the call is told, so the card waits for it), an approval asked and answered, a finished task, a
 * queue change, a refused line, a restart and the reply's end.
 */
export const HISTORY: HistoryRow[] = [
  treeRow({
    order: 1,
    n: 1,
    type: 'node_opened',
    fields: { node: MAIN_AGENT },
  }),
  treeRow({
    order: 2,
    n: 2,
    type: 'prompt_started',
    fields: { text: 'first', messageId: FIRST, queued: [] },
    items: [items.started({ text: 'first', messageId: FIRST })],
  }),
  {
    order: 3,
    channel: 'main',
    n: 1,
    frame: stamped({
      entry: agentRunStarted({
        name: 'main',
        n: 1,
        cause: 'prompt',
        messageId: FIRST,
        text: 'first',
      }),
      order: 3,
    }),
    items: [items.prompt({ messageId: FIRST, text: 'first' })],
  },
  mainEvent({ order: 4, n: 2, event: { seq: 0, type: 'text_delta', text: 'Looking.' } }),
  treeRow({
    order: 5,
    n: 3,
    type: 'node_opened',
    fields: { node: childNode({ id: 'worker', kind: 'agent', spawnedBy: CALL }) },
    items: [items.card('started', { node: 'worker', spawnedBy: CALL })],
  }),
  mainEvent({
    order: 6,
    n: 3,
    event: { seq: 1, type: 'tool_call_started', call: TOOL_CALL, description: 'Start worker' },
  }),
  treeRow({
    order: 7,
    n: 4,
    type: 'approval_requested',
    fields: { node: 'main', request: approvalRequest('a-1') },
  }),
  treeRow({
    order: 8,
    n: 5,
    type: 'approval_resolved',
    fields: { node: 'main', id: 'a-1', response: { decision: 'approve' } },
  }),
  mainEvent({
    order: 9,
    n: 4,
    event: {
      seq: 2,
      type: 'tool_result',
      call: TOOL_CALL,
      description: 'Start worker',
      message: { role: 'tool', toolCallId: CALL, content: 'ok', isError: false },
      durationMs: 1,
    },
  }),
  mainEvent({
    order: 10,
    n: 5,
    event: {
      seq: 3,
      type: 'task_completed',
      task: {
        id: 't1',
        callId: CALL,
        command: 'make',
        description: 'build',
        kind: 'task',
        status: 'completed',
        exitCode: 0,
        startedAt: 1,
        endedAt: 2,
        output: 'built',
      },
    },
  }),
  treeRow({
    order: 11,
    n: 6,
    type: 'queue_changed',
    fields: { queued: ['later'] },
    items: [items.changed(['later'])],
  }),
  treeRow({
    order: 12,
    n: 7,
    type: 'prompt_refused',
    fields: { text: 'rm', messageId: REFUSED, error: 'no skill', queued: [] },
    items: [items.refused({ text: 'rm', error: 'no skill', messageId: REFUSED })],
  }),
  treeRow({
    order: 13,
    n: 8,
    type: 'server_restarted',
    fields: { lostNodes: [{ id: 'job', kind: 'command' }], lostNodeCount: 2, approvalsGivenUp: 1 },
    items: [{ type: 'server_restarted', lostNodeCount: 2, approvalsGivenUp: 1 }],
  }),
  mainEvent({ order: 14, n: 6, event: { seq: 4, type: 'text_delta', text: 'Done.' } }),
  mainEvent({
    order: 15,
    n: 7,
    event: { seq: 5, type: 'done', reason: 'completed', session: MAIN_SESSION },
  }),
];

/** Test-only: the rows up to `order`, which a terminal saw before it went away. */
export const before = (order: number) => HISTORY.filter((row) => row.order <= order);

/** Test-only: the rows after `order`, which were made while it was away or after it came back. */
export const after = (order: number) => HISTORY.filter((row) => row.order > order);

/** Test-only: what a live chat is told for `rows`, in the order they happened. */
export const itemsOf = (rows: readonly HistoryRow[]): ChatItem[] =>
  rows.flatMap((row) => row.items);

/** The number of the last entry of `channel` in `rows`; 0 is the channel's opening. */
const lastOf = (params: { rows: readonly HistoryRow[]; channel: HistoryRow['channel'] }) =>
  Math.max(0, ...params.rows.filter((row) => row.channel === params.channel).map((row) => row.n));

/**
 * Test-only: what the host sends for a subscription from the start when `replayed` is what
 * happened before it and `live` what happens after the replay: both channels' openings, the
 * replayed entries, the end of each channel's replay, then the entries that follow.
 */
export function historyFrames(params: {
  replayed: readonly HistoryRow[];
  live?: readonly HistoryRow[];
}): SentFrames {
  const { replayed, live = [] } = params;

  return [
    treeEntry({ n: 0, type: 'opened' }),
    agentOpened('main'),
    ...replayed.map((row) => row.frame),
    replayedAt({ name: 'tree', cursor: `s${String(lastOf({ rows: replayed, channel: 'tree' }))}` }),
    replayedAt({ name: 'main', cursor: `s${String(lastOf({ rows: replayed, channel: 'main' }))}` }),
    ...live.map((row) => row.frame),
    // Both channels end, which is how a chat learns that the conversation did.
    endedAs({ name: 'tree', reason: 'completed' }),
    endedAs({ name: 'main', reason: 'completed' }),
  ];
}

/**
 * Test-only: a conversation that answers `attachChannels` as a host does for `frames` (the real
 * client reads them) and counts the reopens it was asked for.
 */
export const attachableOver = (frames: SentFrames) =>
  attachableNamed({ frames, nodes: [MAIN_AGENT] });

/** Test-only: `attachableOver` for a tree whose snapshot holds `nodes`: they name the main agents read. */
export function attachableNamed(params: { frames: SentFrames; nodes: object[] }) {
  const { frames, nodes } = params;
  const world = served({
    connections: [[treeSnapshot({ n: 8, nodes })], frames],
  });
  let reopened = 0;
  const id = conversationIdSchema.parse('00000000-0000-4000-8000-0000000000ab');
  const conversation: Pick<RemoteConversation, 'attachChannels' | 'reopenStored'> = {
    attachChannels: (signal) => attachChannels({ client: world.client, id, signal }),
    reopenStored: () => {
      reopened += 1;

      return Promise.resolve();
    },
  };

  return { conversation, asked: world.asked, reopened: () => reopened };
}
