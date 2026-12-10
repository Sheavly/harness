import { StoreError } from '@sheavly/core/errors/store.errors';
import type { ChannelMigrationResult } from '@sheavly/runtime/migration/migration.types';
import type { HistoryMessage } from '@sheavly/protocol/history/history.types';
import type { ToolMessage } from '@sheavly/protocol/message/message.types';
import type { ConversationId, ConversationSummary } from '@sheavly/protocol/server/server.types';
import type { SkillInfo } from '@sheavly/protocol/skill/skill.types';
import type { StoredConversation } from '@sheavly/protocol/store/store.types';
import {
  INTERRUPTED_CALL,
  MAX_PROBLEM_CHANNELS,
  RECORDED_STORE_REASONS,
} from './conversations.constants.js';
import type { LiveConversation, StoredChannelsProblem } from './conversations.types.js';

/** What a UI lists of live conversation `id`: its main session's title and start, and whether a prompt runs. */
export function summaryOf(params: {
  id: ConversationId;
  live: LiveConversation;
}): ConversationSummary {
  const { id, live } = params;
  const { harness, conversation } = live;
  const session = harness.sessions.get(harness.mainSession.id);

  return {
    id,
    title: session?.title ?? '',
    session: harness.mainSession.id,
    running: conversation.running,
    startedAt: session?.startedAt ?? 0,
  };
}

/** A stored conversation marked open that no live conversation owns is `interrupted`. */
export function interruptedIfAbandoned(params: {
  conversation: StoredConversation;
  isLive: boolean;
}): StoredConversation {
  const { conversation, isLive } = params;

  return conversation.status === 'open' && !isLive
    ? { ...conversation, status: 'interrupted' }
    : conversation;
}

/** Whether `stored`'s title has `search`, ignoring case. */
function matchesTitle(params: { stored: StoredConversation; search: string }): boolean {
  const { stored, search } = params;

  return stored.title.toLowerCase().includes(search.toLowerCase());
}

/**
 * Whether `stored` passes a listing's filters: its title has `search` (ignoring case), it was
 * kept in `workspace`, and on `profile`. A filter left out keeps everything.
 */
export function matchesStored(params: {
  stored: StoredConversation;
  search?: string | undefined;
  workspace?: string | undefined;
  profile?: string | undefined;
}): boolean {
  const { stored, search, workspace, profile } = params;

  return (
    (!search || matchesTitle({ stored, search })) &&
    (workspace === undefined || stored.workspace === workspace) &&
    (profile === undefined || stored.profile === profile)
  );
}

/**
 * What a finished migration run is to tell: the problems for the app's log, and how many
 * unreadable channels the stream is to announce. A run that read a channel and found it unreadable
 * (any reason but `known_unreadable`, which was not read, and `parent_unreadable` and
 * `linked_unreadable`, which are held for one that is) is news: it is logged as `unreadable` and announced, all the channels it left
 * in the earlier form counted. A run that only skipped what an earlier one found, or was not tried
 * after a failure, is logged and announces nothing: the stream said it once and nothing changed.
 */
export function migrationOutcome(params: { id: ConversationId; result: ChannelMigrationResult }): {
  problems: StoredChannelsProblem[];
  announce: number;
} {
  const { id, result } = params;
  const { unreadable, skipped } = result;

  if (result.skippedAfterFailure) {
    return { problems: [{ id, kind: 'migration_skipped' }], announce: 0 };
  }

  const found = unreadable.some(
    ({ reason }) =>
      reason !== 'known_unreadable' &&
      reason !== 'parent_unreadable' &&
      reason !== 'linked_unreadable',
  );

  if (found) {
    const channels = unreadable.map((each) => each.channel);

    return {
      problems: [{ id, kind: 'unreadable', ...listedChannels(channels) }],
      announce: unreadable.length,
    };
  }

  return {
    problems:
      skipped.length > 0
        ? [{ id, kind: 'skipped_known_unreadable', ...listedChannels(skipped) }]
        : [],
    announce: 0,
  };
}

/** The ids a problem names, no more than `MAX_PROBLEM_CHANNELS`, and how many there really are. */
function listedChannels(channels: readonly string[]): { channels: string[]; count: number } {
  return { channels: channels.slice(0, MAX_PROBLEM_CHANNELS), count: channels.length };
}

/** The name of what was thrown, which is all of it that may be told: `unknown` for a value that is no error. */
export function thrownName(thrown: unknown): string {
  return thrown instanceof Error ? thrown.name : 'unknown';
}

/**
 * Tells the app a problem. A callback that throws must not stop what it only reports on: whatever
 * it throws is dropped, there being no one above to tell.
 */
export function tellProblem(params: {
  onProblem: ((problem: StoredChannelsProblem) => void) | undefined;
  problem: StoredChannelsProblem;
}): void {
  try {
    params.onProblem?.(params.problem);
  } catch (caughtError) {
    // The app's own callback failed (it is its logger, or a test's): nothing of ours depends on it,
    // and what it threw may be anything, a string included.
    thrownName(caughtError);
  }
}

/**
 * What a migration that threw is to tell: for the stream, the store's own error or `unexpected`
 * (never quoted); for the app's log and the record, only a store's reason or the error's name.
 * Nothing the error says is kept, since a message may hold a path or a stored value.
 *
 * `recorded` says whether the failure is kept with the conversation, so a later open does not try
 * again while no channel changed: only when retrying cannot help, an `invalid` store reason
 * (`RECORDED_STORE_REASONS`) or an unexpected error, which is a bug. Any other store reason may
 * pass (a full disk, a permission) and is tried at every open, a reason not named there included.
 */
export function migrationFailure(caughtError: unknown): {
  failure: StoreError | 'unexpected';
  reason: string;
  recorded: boolean;
} {
  if (caughtError instanceof StoreError) {
    return {
      failure: caughtError,
      reason: caughtError.reason,
      recorded: RECORDED_STORE_REASONS.includes(caughtError.reason),
    };
  }

  return {
    failure: 'unexpected',
    reason: thrownName(caughtError),
    recorded: true,
  };
}

/** Whether `skill` matches `search`: its name or description has it, ignoring case. */
export function matchesSearch(params: { skill: SkillInfo; search: string }): boolean {
  const { skill, search } = params;
  const wanted = search.toLowerCase();

  return (
    skill.name.toLowerCase().includes(wanted) || skill.description.toLowerCase().includes(wanted)
  );
}

/**
 * History a model can be continued from after the process ended mid-run: every tool call has a
 * result. A call with none gets a placeholder (an error, saying it returned nothing) right after
 * the results that did arrive, in the assistant message's call order, stamped `at`. History that
 * is already valid comes back unchanged.
 */
export function repairHistory(params: {
  messages: readonly HistoryMessage[];
  at: number;
}): HistoryMessage[] {
  const { messages, at } = params;
  const repaired: HistoryMessage[] = [];
  let index = 0;

  while (index < messages.length) {
    const message = messages[index];

    if (message === undefined) break;
    repaired.push(message);
    index++;

    if (message.role !== 'assistant') continue;

    // The tool results that follow the assistant message, up to the next message of another role.
    const results: ToolMessage[] = [];

    for (let next = messages[index]; next?.role === 'tool'; next = messages[index]) {
      results.push(next);
      index++;
    }

    const answered = new Set(results.map((result) => result.toolCallId));
    const missing = message.toolCalls.filter((call) => !answered.has(call.id));

    repaired.push(...results, ...missing.map((call) => placeholder({ callId: call.id, at })));
  }

  return repaired;
}

/**
 * Whether `repaired` only adds entries after the `logged` ones (`repairHistory` of a valid
 * history): the log is append-only, so a placeholder in the middle cannot be written.
 */
export function isAppendOnly(params: {
  logged: readonly HistoryMessage[];
  repaired: readonly HistoryMessage[];
}): boolean {
  const { logged, repaired } = params;

  return logged.every((entry, index) => repaired[index] === entry);
}

function placeholder(params: { callId: ToolMessage['toolCallId']; at: number }): ToolMessage {
  return {
    role: 'tool',
    toolCallId: params.callId,
    content: INTERRUPTED_CALL,
    isError: true,
    at: params.at,
  };
}
