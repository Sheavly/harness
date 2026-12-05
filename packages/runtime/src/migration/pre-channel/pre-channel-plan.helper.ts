import type { MessageId } from '@sheavly/protocol/message/message.types';
import {
  candidateOf,
  decideRuns,
  decisionsByNode,
  flatRunsOf,
  keepMatches,
  needsHistory,
} from './pre-channel-join.utils.js';
import { StreamPlanner } from './pre-channel-planner.service.js';
import { resolvePlan } from './pre-channel-resolve.utils.js';
import { readSource } from './pre-channel-sources.helper.js';
import type {
  BuildProblem,
  FlatRun,
  Planned,
  PreChannelSources,
  PromptMatches,
} from './pre-channel.types.js';

/** The history, read once, for the runs that need a prompt's text from it. Empty when none do. */
async function matchesOf(params: {
  runs: readonly FlatRun[];
  queueTexts: ReadonlyMap<string, string>;
  history: PreChannelSources['history'];
}): Promise<PromptMatches> {
  const { runs, queueTexts, history } = params;
  const matches: PromptMatches = { byId: new Map(), byWindow: new Map() };
  const byId = new Map<MessageId, number[]>();
  const windowed: number[] = [];

  runs.forEach(({ run }, index) => {
    if (!needsHistory({ run, queueTexts })) return;

    if (run.messageId === undefined) {
      windowed.push(index);
    } else {
      byId.set(run.messageId, [...(byId.get(run.messageId) ?? []), index]);
    }
  });

  if (byId.size === 0 && windowed.length === 0) return matches;

  for await (const record of readSource({ open: history, reason: 'history_unreadable' })) {
    const candidate = candidateOf(record);

    if (candidate) keepMatches({ matches, runs, byId, windowed, candidate });
  }

  return matches;
}

/**
 * The first pass: reads the stream once, from its first entry to its last, into a plan that is as
 * small as the number of nodes and runs, then the history once more when a prompt's text is not in
 * the stream, and joins the two. Rejects with a `PreChannelError` when a source cannot be read.
 * The problems it counted are the warnings the first pass can find (`unjoined_prompt`,
 * `unmarked_run`, `session_without_info`, and `skipped_entries` when the stream's reader left
 * entries out).
 */
export async function planPreChannel(sources: PreChannelSources): Promise<Planned> {
  const { conversation, stream, history } = sources;
  const planner = new StreamPlanner(conversation);

  for await (const entry of readSource({ open: stream, reason: 'stream_unreadable' })) {
    planner.hearAndPlan(entry);
  }

  const draft = planner.finish();
  const runs = flatRunsOf(draft.nodes);
  const matches = await matchesOf({ runs, queueTexts: draft.queueTexts, history });
  const decided = decideRuns({ runs, queueTexts: draft.queueTexts, matches });
  const plan = resolvePlan({
    draft,
    decisions: decisionsByNode({ runs, decisions: decided.decisions }),
    fallback: conversation,
    windowJoined: decided.windowJoined,
  });
  const found: BuildProblem[] = [
    { kind: 'unjoined_prompt', count: decided.unjoined },
    { kind: 'unmarked_run', count: decided.unmarked },
    { kind: 'skipped_entries', count: sources.skippedEntries?.() ?? 0 },
  ];

  return {
    plan,
    problems: [...draft.problems, ...found.filter(({ count }) => count > 0)],
    skippedByType: sources.skippedByType?.() ?? {},
  };
}
