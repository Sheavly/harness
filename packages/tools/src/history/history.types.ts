import type { HistoryReader } from '@sheavly/runtime/sessions/session-scope.types';
import type { HistoryMessage } from '@sheavly/protocol/history/history.types';
import type { SessionId } from '@sheavly/protocol/session/session.types';

/**
 * What the history tools read through: the host's `history` run service. It answers for the
 * calling session and the sessions under it, so a sub-agent never reads the main agent's history.
 */
export type HistoryToolOptions = {
  history: HistoryReader;
};

/** One match of a search: where the entry is, what it is, and some context around the match. */
export type SearchHit = {
  session: SessionId;
  seq: number;
  role: HistoryMessage['role'];
  /** Where the first match starts in the entry's text, to read around it with `offset`. */
  at: number;
  excerpt: string;
};

/**
 * What one search call found: the matches, how many entries it examined, and `next` when it
 * stopped before the end (it had enough matches, or reached its scan budget): where to resume.
 */
export type SearchPage = { hits: SearchHit[]; scanned: number; next?: HistoryCursor };

/** What a search was limited to: one session, and a span of its entries. All absent: everything. */
export type SearchScope = {
  session?: SessionId | undefined;
  from?: number | undefined;
  to?: number | undefined;
};

/**
 * Where a search resumes: just after entry `seq` of `session`, inside the `scope` the search
 * began with. The scope travels with the cursor so a continued search cannot widen or move it.
 */
export type HistoryCursor = { session: SessionId; seq: number; scope: SearchScope };
