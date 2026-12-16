import type { HistoryMessage } from '@sheavly/protocol/history/history.types';
import type { ToolMessage } from '@sheavly/protocol/message/message.types';
import type { ConversationId, ConversationSummary } from '@sheavly/protocol/server/server.types';
import type { SkillInfo } from '@sheavly/protocol/skill/skill.types';
import type { StoredConversation } from '@sheavly/protocol/store/store.types';
import { INTERRUPTED_CALL } from './conversations.constants.js';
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
