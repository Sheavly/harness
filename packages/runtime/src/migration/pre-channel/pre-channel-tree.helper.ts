import type { ChannelEntry } from '@sheavly/core/store/store.types';
import type { StreamEntry } from '@sheavly/protocol/stream/stream.types';
import {
  agentNodeEntry,
  promptRefusedEntry,
  promptStartedEntry,
  queueChangedEntry,
  treeOpenedEntry,
  workNodeEntry,
} from '../../nodes/tree-channel-entries.utils.js';
import type { OrderStamper } from './pre-channel-order.service.js';
import { readSource } from './pre-channel-sources.helper.js';
import type { NodePlan, PreChannelPlan, PreChannelSources, WorkPlan } from './pre-channel.types.js';

/** A node opening or closing on the tree, and where in the stream. */
type NodeEvent = { seq: number; closes: boolean; node: NodePlan };

/** How far the tree has been written: the next node event, and the next position of the channel. */
type Progress = { index: number; position: number };

/**
 * The tree's node entries in the order they happened. At one `seq` a close comes before an open (an
 * entry that begins a session's next life ends its last), and nodes that end together (the end of
 * the stream) go parent first.
 */
function nodeEventsOf(plan: PreChannelPlan): NodeEvent[] {
  const events = plan.nodes.flatMap((node) => [
    { seq: node.firstSeq, closes: false, node },
    { seq: node.closeSeq, closes: true, node },
  ]);

  return events.sort(
    (a, b) => a.seq - b.seq || Number(b.closes) - Number(a.closes) || a.node.lane - b.node.lane,
  );
}

/**
 * The task a command's or a service's closing entry carries: what it last showed. A command nobody
 * saw end has no exit code or error to carry.
 */
function closingTaskOf(node: WorkPlan) {
  if (!node.lost) return node.last;

  const { exitCode: _code, error: _error, ...unfinished } = node.last;

  return unfinished;
}

/** The node entry of an event: the node opening as it was then, or closing as it ended. */
function nodeEntryOf(params: { event: NodeEvent; position: number }): ChannelEntry {
  const { event, position } = params;
  const { node, closes } = event;
  const type = closes ? 'node_closed' : 'node_opened';
  const at = closes ? node.closeAt : node.firstAt;
  const record = closes ? node.closed : node.opened;

  if (node.shape === 'agent') return agentNodeEntry({ type, node: record, position, at });

  const task = closes ? closingTaskOf(node) : node.first;

  return workNodeEntry({ type, node: record, task, position, at });
}

/** The tree entry a queue entry of the stream becomes: the same notice, with the text a tree entry holds. */
function queueEntryOf(params: {
  entry: StreamEntry & { kind: 'queue' };
  position: number;
}): ChannelEntry {
  const { entry, position } = params;
  const { update } = entry;
  const stamp = { position, at: entry.at };

  if (update.type === 'queue_changed') {
    return queueChangedEntry({
      ...stamp,
      queued: update.queued,
      ...(update.dropped && { dropped: update.dropped }),
    });
  }

  if (update.type === 'prompt_started') {
    return promptStartedEntry({
      ...stamp,
      messageId: update.messageId,
      text: update.text,
      queued: update.queued,
    });
  }

  return promptRefusedEntry({
    ...stamp,
    messageId: update.messageId,
    text: update.text,
    error: update.error,
    queued: update.queued,
  });
}

/** The node entries before stream `seq` `until` that were not written yet, stamped. */
function* nodeEntriesBefore(params: {
  events: readonly NodeEvent[];
  progress: Progress;
  until: number;
  stamper: OrderStamper;
}): Generator<ChannelEntry> {
  const { events, progress, until, stamper } = params;

  for (
    let event = events[progress.index];
    event && event.seq < until;
    event = events[progress.index]
  ) {
    const entry = nodeEntryOf({ event, position: progress.position });

    progress.index += 1;
    progress.position += 1;
    yield stamper.stampAndAdvance({ entry, seq: event.seq });
  }
}

/**
 * The tree channel: `opened`, then a `node_opened` where each node began and a `node_closed` where
 * it ended (the main agent first, a node the stream never saw end closed as `lost`), and the
 * stream's queue notices (`queue_changed`, `prompt_started`, `prompt_refused`) where they were told,
 * so the transcript of a main agent finds each prompt where it was typed. Approvals are not carried:
 * none can still be waiting. The channel is not closed, since the conversation goes on from it.
 * The stream is read only when it holds queue entries.
 */
export async function* treeChannelEntries(params: {
  plan: PreChannelPlan;
  stream: PreChannelSources['stream'];
  stamper: OrderStamper;
}): AsyncGenerator<ChannelEntry> {
  const { plan, stream, stamper } = params;
  const events = nodeEventsOf(plan);
  const progress: Progress = { index: 0, position: 1 };
  const opened = treeOpenedEntry({ position: 0, at: plan.nodes[0]?.firstAt ?? plan.endAt });

  yield stamper.stampAndAdvance({ entry: opened, seq: 0 });

  if (plan.queueEntries > 0) {
    const source = readSource({ open: stream, reason: 'stream_unreadable', channel: 'tree' });

    for await (const entry of source) {
      if (entry.kind !== 'queue') continue;

      yield* nodeEntriesBefore({ events, progress, until: entry.seq, stamper });

      const queued = queueEntryOf({ entry, position: progress.position });

      progress.position += 1;
      yield stamper.stampAndAdvance({ entry: queued, seq: entry.seq });
    }
  }

  yield* nodeEntriesBefore({ events, progress, until: Number.POSITIVE_INFINITY, stamper });
}
