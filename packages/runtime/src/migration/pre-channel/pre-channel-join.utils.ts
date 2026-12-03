import type { HistoryRecord } from '@sheavly/protocol/history/history.types';
import type { MessageId } from '@sheavly/protocol/message/message.types';
import { partsText } from '@sheavly/protocol/message/message.utils';
import type { NodeId } from '@sheavly/protocol/node/node.types';
import { head } from '../../nodes/node-channel-entries.utils.js';
import { MAX_RUN_TEXT_CHARS } from './pre-channel.constants.js';
import type {
  AgentDraft,
  DecidedRuns,
  FlatRun,
  PlanDraft,
  PromptCandidate,
  PromptMatches,
  RunDecision,
} from './pre-channel.types.js';

/** Every run of every main agent of the draft, the runs of one node together, nodes in plan order. */
export function flatRunsOf(nodes: PlanDraft['nodes']): FlatRun[] {
  return nodes
    .filter((node): node is AgentDraft => node.shape === 'agent')
    .flatMap((node) => node.records.map((run) => ({ node: node.id, run })));
}

/**
 * Whether a run's prompt must come from the history: the queue holds the text of the prompts it
 * started, so the history is read only for a run that no queue entry names and that is not a wake
 * (a wake has no prompt of its own).
 */
export function needsHistory(params: {
  run: FlatRun['run'];
  queueTexts: ReadonlyMap<string, string>;
}): boolean {
  const { run, queueTexts } = params;

  if (run.cause !== 'prompt') return false;

  return run.messageId === undefined || !queueTexts.has(run.messageId);
}

/**
 * The message a history record is, when a person wrote it: its text as the person typed it (the
 * text of its parts when it ran skills, else what the model saw), cut to what a run's entry holds.
 */
export function candidateOf(record: HistoryRecord): PromptCandidate | undefined {
  const { entry } = record;

  if (entry.role !== 'user') return undefined;

  const typed = entry.parts ? partsText(entry.parts) : entry.content;

  return { id: entry.id, at: entry.at, text: head({ text: typed, length: MAX_RUN_TEXT_CHARS }) };
}

/**
 * Notes a history message in `matches` as the text of the runs it may be: the runs that name its
 * id, and the runs that name no id, were started by a prompt and began after it was written: its
 * time lies after the life of the session opened and after the run before ended, and not after the
 * run's first event. A message that has the id of a run is no other run's window message. Changes
 * `matches`.
 */
export function keepMatches(params: {
  matches: PromptMatches;
  runs: readonly FlatRun[];
  byId: ReadonlyMap<MessageId, number[]>;
  windowed: readonly number[];
  candidate: PromptCandidate;
}): void {
  const { matches, runs, byId, windowed, candidate } = params;
  const { id, at } = candidate;

  for (const index of id === undefined ? [] : (byId.get(id) ?? [])) {
    matches.byId.set(index, [...(matches.byId.get(index) ?? []), candidate]);
  }

  if (at === undefined || (id !== undefined && byId.has(id))) return;

  for (const index of windowed) {
    const run = runs[index]?.run;

    if (
      run &&
      at >= (run.opened ?? Number.NEGATIVE_INFINITY) &&
      at > (run.since ?? Number.NEGATIVE_INFINITY) &&
      at <= run.at
    ) {
      matches.byWindow.set(index, [...(matches.byWindow.get(index) ?? []), candidate]);
    }
  }
}

/** The one element of `list`, or none when it has none or more than one: a join that is not certain. */
const onlyOne = <T>(list: readonly T[] | undefined): T | undefined =>
  list?.length === 1 ? list[0] : undefined;

/**
 * The messages that lie in the window of more than one run: whichever run they are joined to would
 * be a guess.
 */
function sharedBetweenWindows(matches: PromptMatches): Set<PromptCandidate> {
  const seen = new Set<PromptCandidate>();
  const shared = new Set<PromptCandidate>();

  for (const found of matches.byWindow.values()) {
    for (const candidate of found) {
      if (seen.has(candidate)) shared.add(candidate);

      seen.add(candidate);
    }
  }

  return shared;
}

/**
 * Joins the history to the runs. A wake needs no text. A prompt takes its text from the queue entry
 * that started it, else from the one history message that has its id. A run whose events name no
 * message and that a prompt started takes the one history message in its window, with the id that
 * message has, and is counted in `windowJoined`; a run that names none and began with what a woken
 * agent is told is a wake the stream cannot name, so it takes none. When the join is not certain (no
 * message, several, one that two windows hold, or one with no id) the run has no start entry and is
 * counted, never given a guess: a prompt that cannot be joined is `unjoined`, a run with no message at
 * all that is not told by any is `unmarked`.
 */
export function decideRuns(params: {
  runs: readonly FlatRun[];
  queueTexts: ReadonlyMap<string, string>;
  matches: PromptMatches;
}): DecidedRuns {
  const { runs, queueTexts, matches } = params;
  const shared = sharedBetweenWindows(matches);
  const decisions: (RunDecision | undefined)[] = [];
  let unjoined = 0;
  let unmarked = 0;
  let windowJoined = 0;

  runs.forEach(({ run }, index) => {
    const { messageId } = run;

    if (messageId !== undefined && run.cause === 'wake') {
      decisions.push({ cause: 'wake', messageId });

      return;
    }

    if (messageId === undefined && run.cause === 'wake') {
      decisions.push(undefined);
      unmarked += 1;

      return;
    }

    if (messageId !== undefined) {
      const text = queueTexts.get(messageId) ?? onlyOne(matches.byId.get(index))?.text;

      decisions.push(text === undefined ? undefined : { cause: 'prompt', messageId, text });

      if (text === undefined) unjoined += 1;

      return;
    }

    const found = matches.byWindow.get(index) ?? [];
    const only = onlyOne(found);
    const joined = only && !shared.has(only) && only.id !== undefined ? only : undefined;

    decisions.push(
      joined?.id === undefined
        ? undefined
        : { cause: 'prompt', messageId: joined.id, text: joined.text },
    );

    if (found.length === 0) unmarked += 1;
    else if (joined) windowJoined += 1;
    else unjoined += 1;
  });

  return { decisions, unjoined, unmarked, windowJoined };
}

/** The decisions of each node's runs, by node, in the order of the node's runs. */
export function decisionsByNode(params: {
  runs: readonly FlatRun[];
  decisions: readonly (RunDecision | undefined)[];
}): Map<NodeId, (RunDecision | undefined)[]> {
  const byNode = new Map<NodeId, (RunDecision | undefined)[]>();

  params.runs.forEach(({ node }, index) => {
    byNode.set(node, [...(byNode.get(node) ?? []), params.decisions[index]]);
  });

  return byNode;
}
