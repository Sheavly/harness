import { ToolCallError } from '@sheavly/core/errors/tool.errors';
import { redactDiagnosticText } from '@sheavly/core/text/diagnostic-text.utils';
import type { SessionId } from '@sheavly/protocol/session/session.types';
import type { HistoryMessage } from '@sheavly/protocol/history/history.types';
import type { HistorySession } from '@sheavly/runtime/sessions/session-scope.types';
import { MAX_SCAN_ENTRIES, MAX_SEARCH_LIMIT } from './history.constants.js';
import type {
  HistoryCursor,
  HistoryToolOptions,
  SearchHit,
  SearchPage,
  SearchScope,
} from './history.types.js';
import { entryText, excerptAround, matchIndex, sameScope } from './history.utils.js';

/**
 * The sessions a search looks through, by start time (main first, then id, on a tie): `session`
 * alone, or all of those under the `caller`, starting at the cursor's session when resuming.
 * Released sessions are included, since their stored history stays readable, and the order does
 * not change when one is released, so a cursor taken before a release still resumes in the right
 * place. A `session` or cursor that names none of them, which is any session of another branch,
 * is refused as one that never was.
 */
function sessionsToSearch(params: {
  options: HistoryToolOptions;
  caller: SessionId;
  session: SessionId | undefined;
  cursor: HistoryCursor | undefined;
}): HistorySession[] {
  const { options, caller, session, cursor } = params;
  const known = options.history.sessions(caller);
  const wanted = session ? known.filter((each) => each.id === session) : known;

  if (session && wanted.length === 0) throw unknownSession(session);

  if (!cursor) return wanted;

  const at = wanted.findIndex((each) => each.id === cursor.session);

  if (at === -1) throw unknownSession(cursor.session);

  return wanted.slice(at);
}

/**
 * One session's entries from `from` to `to` (inclusive, to the end when absent) searched for
 * `query`: at most `room` matches, and at most `budget` entries examined. `last` is the `seq` of
 * the last entry examined, and `stopped` says why it ended early (`limit` or `budget`) or that it
 * reached the end of the span.
 */
async function searchSession(params: {
  options: HistoryToolOptions;
  caller: SessionId;
  info: HistorySession;
  span: { from: number; to: number | undefined };
  query: string;
  room: number;
  budget: number;
  signal: AbortSignal;
}): Promise<{
  hits: SearchHit[];
  scanned: number;
  last: number | undefined;
  stopped: 'limit' | 'budget' | 'end';
}> {
  const { options, caller, info, span, query, room, budget, signal } = params;
  const log = options.history.log({ sessionId: caller, target: info.id });

  if (!log) throw unknownSession(info.id);

  const hits: SearchHit[] = [];
  let scanned = 0;
  let last: number | undefined;

  for await (const record of log.read(span.from)) {
    signal.throwIfAborted();

    if (span.to !== undefined && record.seq > span.to) break;

    scanned += 1;
    last = record.seq;

    // Stored history can hold a secret a person or a command printed; retrieval must not bring it
    // back into the model's context, events and logs.
    const text = redactDiagnosticText(entryText(record.entry));
    // One matcher for the hit, its offset and its excerpt, so they can never disagree.
    const at = matchIndex({ text, query });

    if (at >= 0) {
      hits.push({
        session: info.id,
        seq: record.seq,
        role: record.entry.role,
        at,
        excerpt: excerptAround({ text, at }),
      });
    }

    if (hits.length === room) return { hits, scanned, last, stopped: 'limit' };
    if (scanned === budget) return { hits, scanned, last, stopped: 'budget' };
  }

  return { hits, scanned, last, stopped: 'end' };
}

/**
 * Looks for `query` (ignoring case) in the original entries of the conversation's sessions, the
 * main one first and then its sub-agents in the order they started, `limit` results at a time and
 * examining at most `MAX_SCAN_ENTRIES` entries a call. `from` and `to` narrow it to a span of
 * entries of one `session`. `cursor` resumes just after the last entry an earlier call examined,
 * inside the same span. `next` is set when the call stopped early (enough matches, or the scan
 * budget), and may lead to an empty page when nothing more matches. Throws a `ToolCallError` for
 * a `session` or a `cursor` that names no session under the `caller`, or a span without a
 * session or with `from` after `to`.
 */
export async function searchHistory(params: {
  options: HistoryToolOptions;
  /** The session that is searching: it reads its own history and that of the sessions under it. */
  caller: SessionId;
  query: string;
  session?: SessionId | undefined;
  span?: { from?: number | undefined; to?: number | undefined };
  limit: number;
  cursor?: HistoryCursor | undefined;
  signal: AbortSignal;
}): Promise<SearchPage> {
  const { options, caller, query, cursor, signal } = params;
  const asked: SearchScope = { session: params.session, ...params.span };

  assertCursorScope({ cursor, asked });

  const { session, from = 0, to } = cursor?.scope ?? asked;

  assertValidSpan({ session, from, to });

  const limit = Math.min(params.limit, MAX_SEARCH_LIMIT);
  const hits: SearchHit[] = [];
  let scanned = 0;

  for (const info of sessionsToSearch({ options, caller, session, cursor })) {
    // Only the cursor's own session resumes mid-way; every later one is read from its start.
    const resumeAt = info.id === cursor?.session ? cursor.seq + 1 : 0;
    const page = await searchSession({
      options,
      caller,
      info,
      span: { from: Math.max(from, resumeAt), to },
      query,
      room: limit - hits.length,
      budget: MAX_SCAN_ENTRIES - scanned,
      signal,
    });

    hits.push(...page.hits);
    scanned += page.scanned;

    if (page.stopped !== 'end' && page.last !== undefined) {
      return {
        hits,
        scanned,
        next: { session: info.id, seq: page.last, scope: { session, from, to } },
      };
    }
  }

  return { hits, scanned };
}

/**
 * A cursor carries the session and span its search began with. A call that names a different one
 * is refused rather than silently ignored; one that names none continues the original.
 */
function assertCursorScope(params: {
  cursor: HistoryCursor | undefined;
  asked: SearchScope;
}): void {
  const { cursor, asked } = params;
  const named = asked.session !== undefined || asked.from !== undefined || asked.to !== undefined;

  if (cursor && named && !sameScope({ a: cursor.scope, b: asked })) {
    throw new ToolCallError({
      reason: 'invalid_input',
      message:
        'This cursor belongs to a search over a different session or span: leave session, from and to out to continue it, or start a new search without the cursor',
    });
  }
}

/** A span names entries of one session, so it needs one, and cannot end before it begins. */
function assertValidSpan(params: {
  session: SessionId | undefined;
  from: number;
  to: number | undefined;
}): void {
  const { session, from, to } = params;

  if ((from > 0 || to !== undefined) && session === undefined) {
    throw new ToolCallError({
      reason: 'invalid_input',
      message:
        'A span (from, to) names entries of one session, so give its session too: entry numbers mean nothing across sessions',
    });
  }

  if (to !== undefined && from > to) {
    throw new ToolCallError({
      reason: 'invalid_input',
      message: `The span starts at entry ${String(from)} but ends at ${String(to)}`,
    });
  }
}

/**
 * Entry `seq` of `session`, as stored but with credential forms redacted; a `ToolCallError` when
 * there is none, or when `session` is not the `caller` or under it. The text is whole: cutting it
 * to a readable length is the tool's job (see `offset` of the tool).
 */
export async function readHistoryEntry(params: {
  options: HistoryToolOptions;
  caller: SessionId;
  session: SessionId;
  seq: number;
  signal: AbortSignal;
}): Promise<{ role: HistoryMessage['role']; text: string }> {
  const { options, caller, session, seq, signal } = params;
  const log = options.history.log({ sessionId: caller, target: session });

  if (!log) throw unknownSession(session);

  for await (const record of log.read(seq)) {
    signal.throwIfAborted();

    if (record.seq === seq) {
      return { role: record.entry.role, text: redactDiagnosticText(entryText(record.entry)) };
    }

    break;
  }

  throw new ToolCallError({
    reason: 'not_found',
    message: `Session ${session} has no entry ${String(seq)}`,
  });
}

function unknownSession(session: SessionId): ToolCallError {
  return new ToolCallError({
    reason: 'not_found',
    message: `No session ${session} in this conversation`,
  });
}
