import type { SessionId } from '@sheavly/protocol/session/session.types';
import type { NodeDetail } from '@sheavly/runtime/nodes/node-reader.types';
import type { HistoryReader } from '@sheavly/runtime/sessions/session-scope.types';
import { formatActivity } from './nodes-activity.utils.js';
import { MAX_ACTIVITY_ENTRIES } from './nodes.constants.js';
import {
  activityNoHistoryNote,
  activityNotAnAgentNote,
  activityUnreadableNote,
} from './nodes.prompt.js';
import type { ActivityPage } from './nodes.types.js';

/**
 * The entries of `target`'s stored history after `since` (from the first when none), at most
 * `MAX_ACTIVITY_ENTRIES`, and whether more follow. Entry numbers are the log's own `seq`, which
 * never changes and has no gap, so a caller that passes back the last one it saw gets what is new
 * with nothing missed and nothing repeated. Nothing when `target` is not the caller or under it.
 */
async function readActivity(params: {
  history: HistoryReader;
  caller: SessionId;
  target: SessionId;
  since: number | undefined;
  signal: AbortSignal;
}): Promise<ActivityPage | undefined> {
  const { history, caller, target, since, signal } = params;
  const log = history.log({ sessionId: caller, target });

  if (!log) return undefined;

  const records: ActivityPage['records'] = [];

  for await (const record of log.read(since === undefined ? 0 : since + 1)) {
    signal.throwIfAborted();

    if (records.length === MAX_ACTIVITY_ENTRIES) return { records, more: true };

    records.push(record);
  }

  return { records, more: false };
}

/**
 * The activity section for one node, as text: what a sub-agent has done, from its stored history,
 * or the one line that says why there is none (a node that is no sub-agent, or a conversation that
 * keeps no history).
 */
export async function activityOf(params: {
  history: HistoryReader | undefined;
  detail: NodeDetail;
  caller: SessionId;
  since: number | undefined;
  signal: AbortSignal;
}): Promise<string> {
  const { history, detail, caller, since, signal } = params;
  const { node } = detail;

  if (node.kind !== 'agent' || node.sessionId === undefined) return activityNotAnAgentNote(node.id);

  if (!history) return activityNoHistoryNote;

  const page = await readActivity({ history, caller, target: node.sessionId, since, signal });

  return page ? formatActivity({ page, since }) : activityUnreadableNote;
}
