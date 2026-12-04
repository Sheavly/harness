import { isDeepStrictEqual } from 'node:util';
import {
  MAX_NODE_CALL_ID_CHARS,
  MAX_NODE_STATUS_CHARS,
  MAX_NODE_TITLE_CHARS,
} from '@sheavly/protocol/node/node.constants';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import type { SessionInfo } from '@sheavly/protocol/session/session.types';
import { OBSERVED_FIELDS } from './restore-compare.constants.js';
import type { RestoreComparison, RestoreObservation } from './restore-compare.types.js';

/** `text` as a node keeps a line: whitespace collapsed to single spaces, trimmed, and capped. */
function lineOf(params: { text: string; max: number }): string {
  return params.text.replace(/\s+/gu, ' ').trim().slice(0, params.max);
}

/**
 * `session` with the fields a node keeps in a capped, one-line form read the same way: a session
 * restored from the stream keeps its title, status and call as it was given, one restored from the
 * tree has them as the node holds them, and neither is the difference a comparison looks for.
 */
export function normalisedSession(session: SessionInfo): SessionInfo {
  const { status, title } = session;
  const same = {
    ...session,
    title: lineOf({ text: title, max: MAX_NODE_TITLE_CHARS }),
    ...(status !== undefined && { status: lineOf({ text: status, max: MAX_NODE_STATUS_CHARS }) }),
  };

  if (!('startedByCall' in same)) return same;

  return {
    ...same,
    startedByCall: callIdSchema.parse(
      lineOf({ text: same.startedByCall, max: MAX_NODE_CALL_ID_CHARS }),
    ),
  };
}

/**
 * Whether two observed restores are the same, and where they are not: the names of the fields that
 * differ and how many entries each field holds in the first (`counts`). Released ids are compared
 * as a set, since the order a release is written in is not one a restore keeps.
 */
export function compareRestores(params: {
  from: RestoreObservation;
  to: RestoreObservation;
  /**
   * How far apart two restores' end times of a sub-agent they closed as lost may be and still read
   * as the same: each stamps it when it runs, and two restores run one after the other.
   */
  endedAtToleranceMs?: number;
}): RestoreComparison {
  const { from, endedAtToleranceMs = 0 } = params;
  const to = {
    ...params.to,
    sessions: params.to.sessions.map((session, index) => {
      const { endedAt } = from.sessions[index] ?? {};

      return endedAt !== undefined &&
        session.endedAt !== undefined &&
        Math.abs(session.endedAt - endedAt) <= endedAtToleranceMs
        ? { ...session, endedAt }
        : session;
    }),
  };
  const byId = (observation: RestoreObservation) =>
    [...observation.released].sort((left, right) => left.id.localeCompare(right.id));
  const differing = OBSERVED_FIELDS.filter((field) =>
    field === 'released'
      ? !isDeepStrictEqual(byId(from), byId(to))
      : !isDeepStrictEqual(from[field], to[field]),
  );

  return {
    equal: differing.length === 0,
    differing,
    counts: {
      sessions: from.sessions.length,
      released: from.released.length,
      isReleased: from.isReleased.length,
      lastTokens: from.lastTokens.filter(([, tokens]) => tokens !== undefined).length,
      messages: from.messages.filter(([, message]) => message !== undefined).length,
      owed: from.owed.length,
    },
  };
}
