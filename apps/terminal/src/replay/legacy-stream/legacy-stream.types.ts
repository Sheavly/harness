/** @deprecated The old stream form exists only for conversations stored before channels; it is removed together with the old stream types. */

import type { RunOutcome, SessionId, SessionState } from '@sheavly/protocol/session/session.types';
import type { LegacyStreamEntry } from '@sheavly/core/store/legacy-stream.types';
import type { TaskId } from '@sheavly/protocol/task/task.types';
import type { FailureProblem } from '@sheavly/runtime/migration/pre-channel/pre-channel.types';
import type { RUN_CONVERSION_REASONS } from './legacy-stream.constants.js';

/** Where a stored stream came from: a conversation's `stream.jsonl`, or a run's `sessions.sse`. */
export type StreamSource = 'conversation' | 'run';

/**
 * What was read from a stored stream, and what was wrong with the file. `invalidLines` are 1-based
 * numbers of lines (or frames) that were not an entry; their text is never kept, since a stored
 * conversation is private.
 */
export type StoredStream = {
  source: StreamSource;
  file: string;
  entries: LegacyStreamEntry[];
  /** The last line (or frame) was cut off, as a crash leaves it; it is not in `entries`. */
  truncatedLastLine: boolean;
  invalidLines: number[];
};

/** Why a workbook run could not be converted to channels: a label from a closed list. */
export type RunConversionReason = (typeof RUN_CONVERSION_REASONS)[number] | FailureProblem;

/** The entries of a run's `sessions.sse`, as the migration to channels reads them. */
export type RunStream = {
  entries: LegacyStreamEntry[];
  /** The label of each frame the migration leaves out (an event the schema no longer knows). */
  skipped: string[];
  /** How many frames are not an entry of the old stream and not a skippable event. */
  invalid: number;
};

/** What the replay command line asks for of a stored stream. */
export type LegacyReplayOptions = {
  /** A folder, or a workbook run by id, number or `last`. */
  target: string;
  /** The first `seq` to replay. */
  from: number;
  /** Only this session's entries, and the one the renderer takes as the main session. */
  session?: SessionId;
  json: boolean;
  summary: boolean;
};

/** A jump in `seq`: the entry after `after` was `next`, not `after + 1`. */
export type SeqGap = { after: number; next: number };

/** A session as its last update left it. */
export type SessionSummary = {
  id: SessionId;
  title: string;
  /** The session that started it; none for the main session. */
  parent?: SessionId;
  state: SessionState;
  lastOutcome?: RunOutcome;
};

/** A background task as its last update left it. */
export type TaskSummary = {
  id: TaskId;
  command: string;
  status: string;
  exitCode?: number | null;
};

/** What a stored stream says about itself, for a person debugging a conversation. */
export type ReplaySummary = {
  source: StreamSource;
  entries: number;
  /** How many entries of each `<kind>:<type>`, in the order first seen. */
  kinds: Record<string, number>;
  sessions: SessionSummary[];
  tasks: TaskSummary[];
  gaps: SeqGap[];
  truncatedLastLine: boolean;
  invalidLines: number[];
  /** How the main session's run ended, when its `done` is there; else the run never ended. */
  outcome?: RunOutcome;
};
