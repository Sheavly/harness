import { errorCode } from '@sheavly/runtime/errors/errors.utils';
import { LIVE_WINDOW_MS } from './format-census.constants.js';
import { UnreadableEvidenceError } from './format-census.errors.js';
import type { CensusEntry, ChainVerdict, ConversationFacts } from './format-census.types.js';

/**
 * One conversation's facts as the census counts it. `latest` is the version the code reads;
 * `verdict` is what the steps' checks said, asked only of a conversation below it (so it is
 * `undefined` for one at or past it, or whose version file cannot be used); `nowMs` is the time a
 * conversation is judged live against. Pure.
 */
export function censusEntryOf(params: {
  facts: ConversationFacts;
  verdict: ChainVerdict | undefined;
  latest: number;
  nowMs: number;
}): CensusEntry {
  const { facts, verdict, latest, nowMs } = params;
  const { version } = facts;
  const known = version.kind === 'unreadable' ? undefined : version.version;

  return {
    kind: 'read',
    id: facts.id,
    version,
    below: known !== undefined && known < latest,
    newer: known !== undefined && known > latest,
    verdict,
    hasStream: facts.hasStream,
    hasChannels: facts.hasChannels,
    noUsableTree: !facts.treeUsable,
    halfForm: facts.hasChannels && !facts.hasTreeFile && !facts.hasStream,
    live: nowMs - facts.newestMtimeMs < LIVE_WINDOW_MS,
  };
}

/**
 * The closed code of a failure to read a conversation folder as it is, or `undefined` for a failure
 * that is not one: the code of an `UnreadableEvidenceError`, or the OS code (`EACCES`, `ENOTDIR`,
 * `ELOOP`) of the error or of its cause. Never the message, which may name a path.
 */
export function unreadableCodeOf(caughtError: unknown): string | undefined {
  if (caughtError instanceof UnreadableEvidenceError) return caughtError.code;

  const cause = caughtError instanceof Error ? caughtError.cause : undefined;

  return errorCode(caughtError) ?? errorCode(cause);
}
