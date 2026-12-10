import type { Dirent } from 'node:fs';
import type { FormatReason, FormatVersion } from '@sheavly/core/store/format.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';

/**
 * What a run of the steps did to one conversation: the version it had, the one it has, how many
 * steps ran. `current` is false when a step said it had nothing to do yet (`FormatStep.applies`):
 * the chain stopped there, `to` is the version reached, and the conversation is asked again at
 * its next access. `skipped` is the name of the `optional` step that failed, when one did: the
 * conversation stays at that step's `from` version and opens as it is.
 */
export type FormatUpgrade = {
  from: FormatVersion;
  to: FormatVersion;
  steps: number;
  current: boolean;
  skipped?: string;
};

/**
 * What a runner or a store tells about the form of a conversation, counts and closed reasons only
 * (never a path or anything stored): `progress` how far the step being run is, `upgraded` steps ran
 * and the conversation is now at `to`, and `refused` the conversation was not opened, for `reason`, and `step_skipped` an `optional` step `step`
 * failed and the conversation stays at version `from` and was opened as it is.
 */
export type FormatEvent =
  | ({ kind: 'progress' } & FormatProgress)
  | {
      kind: 'upgraded';
      id: ConversationId;
      from: FormatVersion;
      to: FormatVersion;
      steps: number;
      durationMs: number;
    }
  | { kind: 'refused'; id: ConversationId; reason: FormatReason }
  | { kind: 'step_skipped'; id: ConversationId; step: string; from: FormatVersion };

/**
 * How far an upgrade is, as counts: the step being run (`from` to `to`) and how many units of work
 * (entries, channels) it says are done, 0 when it starts, and of how many when it knows.
 */
export type FormatProgress = {
  id: ConversationId;
  from: FormatVersion;
  to: FormatVersion;
  done: number;
  total?: number | undefined;
};

/**
 * The places a runner can be stopped at, for a test to play a failure or a crash there: just before
 * a step runs, before its result is checked, before the version file moves to the step's target,
 * and just after it has.
 */
export type FormatPoint = 'before_run' | 'before_verify' | 'before_version' | 'after_version';

/**
 * Called at each `FormatPoint` with the step's id. One that throws fails as a disk would; one that
 * never settles is a process that died there. It is for a test: nothing in production passes one.
 */
export type FormatHook = (reached: { point: FormatPoint; step: string }) => Promise<void> | void;

/**
 * What a conversation's folder is seen to hold, by name, for deciding which form an unversioned
 * conversation is in: the names directly in its folder (`history.json`, `stream.jsonl`,
 * `channels`) and the files of its `channels` folder as `channels/<file>`.
 */
export type FormatEvidence = { names: ReadonlySet<string> };

/** How the evidence lists a folder (`readFolderEntries`); a test passes one that counts or fails. */
export type ReadFolder = (folder: string) => Promise<Dirent[]>;

/** One rule of the detector: an unversioned conversation that `matches` is in the form `version`. */
export type DetectionRule = {
  version: FormatVersion;
  matches(evidence: FormatEvidence): boolean;
};
