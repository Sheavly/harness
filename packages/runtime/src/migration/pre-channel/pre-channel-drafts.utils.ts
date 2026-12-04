import type { TaskInfo } from '@sheavly/protocol/task/task.types';
import type {
  AgentDraft,
  NodeEnd,
  SegmentState,
  SessionFallback,
  SpawnPoint,
  SpawnState,
  WorkDraft,
  WorkState,
} from './pre-channel.types.js';
import {
  agentNode,
  endOfEndedSession,
  endOfIdleSession,
  endOfLostNode,
  endOfSettledTask,
  workNode,
} from './pre-channel-nodes.utils.js';

/** A spawn point as the draft keeps it: the parent's node, not the parent's state. */
const spawnPointOf = (spawn: SpawnState | undefined): SpawnPoint | undefined =>
  spawn && { parent: spawn.parent.id, steps: spawn.steps, runs: spawn.runs };

/** How, and where in the stream, an agent's life ended. */
type SegmentEnd = { end: NodeEnd; seq: number; at: number };

/**
 * How a life of a session ended. One whose end the stream said ends as its last snapshot said, at
 * the `seq` the stream closed it (the run's `done` that followed, or the end itself when none
 * did). An agent still idle when the stream stops ends as a live close of an idle agent does, with
 * how its last run ended; one still running was not seen to end and is `lost`, as a reopen closes
 * what it finds open. Both end at the end of the stream.
 */
function endOfSegment(params: {
  segment: SegmentState;
  endSeq: number;
  endAt: number;
}): SegmentEnd {
  const { segment, endSeq, endAt } = params;
  const { ended, close, latest } = segment;
  const settled = ended && endOfEndedSession({ info: ended.info, at: close?.at ?? ended.at });

  if (ended && settled) {
    return { end: settled, seq: close?.seq ?? ended.seq, at: settled.endedAt };
  }

  const at = Math.max(endAt, segment.firstAt);

  if (latest?.state === 'idle') {
    return { end: endOfIdleSession({ info: latest, at }), seq: endSeq, at };
  }

  return { end: endOfLostNode({ outcome: latest?.lastOutcome, at }), seq: endSeq, at };
}

/** The draft of an agent life, once the stream is read to its end. */
export function agentDraftOf(params: {
  segment: SegmentState;
  endSeq: number;
  endAt: number;
  fallback: SessionFallback;
}): AgentDraft {
  const { segment, endSeq, endAt, fallback } = params;
  const { end, seq, at } = endOfSegment({ segment, endSeq, endAt });
  const info = segment.firstInfo;
  const parent = segment.parent?.id;
  const record = (closing: NodeEnd | undefined, from = info) =>
    agentNode({
      id: segment.id,
      session: segment.session,
      parent,
      info: from,
      startedAt: info?.startedAt ?? segment.firstAt,
      fallback,
      state: 'running',
      end: closing,
    });

  return {
    shape: 'agent',
    id: segment.id,
    session: segment.session,
    segment: segment.index,
    parent,
    lane: segment.lane,
    firstSeq: segment.firstSeq,
    firstAt: segment.firstAt,
    closeSeq: seq,
    closeAt: at,
    opened: record(undefined),
    closed: record(end, segment.ended?.info ?? segment.latest ?? info),
    spawn: spawnPointOf(segment.spawn),
    records: segment.tracker?.records ?? [],
  };
}

/**
 * The task as its node opens. A task that started before its output was captured says no log, and
 * the log it ended with is where its output is: the node opens naming it, with nothing in it yet,
 * as a task that started capturing does.
 */
function openingTaskOf(work: WorkState): TaskInfo {
  const { first, last } = work;

  if (first.outputLog !== undefined || last.outputLog === undefined) return first;

  return { ...first, outputLog: { ref: last.outputLog.ref, bytes: 0, status: 'capturing' } };
}

/** The draft of a command or a service, once the stream is read to its end. */
export function workDraftOf(params: { work: WorkState; endSeq: number; endAt: number }): WorkDraft {
  const { work, endSeq, endAt } = params;
  const lost = work.ended === undefined;
  const at = Math.max(endAt, work.first.startedAt);
  const end = lost ? endOfLostNode({ at }) : endOfSettledTask(work.last);
  const first = openingTaskOf(work);
  const node = (closing: NodeEnd | undefined, task = first) =>
    workNode({ id: work.id, parent: work.parent.id, task, end: closing });

  return {
    shape: 'work',
    id: work.id,
    parent: work.parent.id,
    lane: work.lane,
    firstSeq: work.firstSeq,
    firstAt: work.firstAt,
    closeSeq: work.ended?.seq ?? endSeq,
    closeAt: work.ended ? end.endedAt : at,
    opened: node(undefined),
    closed: node(end, work.last),
    first,
    last: work.last,
    lost,
    spawn: spawnPointOf(work.spawn),
  };
}
