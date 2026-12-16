import type { ConversationId } from '@sheavly/protocol/server/server.types';

/**
 * How a conversation's version was found: `stamped` the version file says it, `inferred` there is
 * none and the detector judged it from the names its folder holds, `unreadable` the version file is
 * there and cannot be used (the chain would refuse the conversation).
 */
export type VersionFact =
  | { kind: 'stamped'; version: number }
  | { kind: 'inferred'; version: number }
  | { kind: 'unreadable' };

/**
 * What one conversation's folder shows, read and never changed: flags, never a line of what the
 * conversation says. `treeUsable` is "the tree channel's first line and its last complete line are
 * stored channel entries".
 */
export type ConversationFacts = {
  id: ConversationId;
  version: VersionFact;
  hasStream: boolean;
  hasChannels: boolean;
  hasTreeFile: boolean;
  treeUsable: boolean;
  newestMtimeMs: number;
};

/**
 * What the real steps' checks say of one conversation, asked in order from its version as the
 * runner asks them: `clear` no step stops the chain; `stuck` a step has nothing to read and its work
 * is not there (`applies` and `satisfied` both false: the conversation stays below the current
 * version); `check_failed` a step's check threw (the conversation is refused); `optional_skipped`
 * the check of an optional step threw (it stays at that version and opens as it is). `step` is the
 * step's place in the chain. `unjudged` is true when a step after one that is still to run could not
 * be asked.
 */
export type ChainVerdict =
  | { state: 'clear'; unjudged: boolean }
  | { state: 'stuck' | 'check_failed' | 'optional_skipped'; step: number; unjudged: boolean };

/** One conversation as the census counts it. */
export type CensusEntry =
  | {
      kind: 'read';
      id: ConversationId;
      version: VersionFact;
      below: boolean;
      newer: boolean;
      verdict: ChainVerdict | undefined;
      hasStream: boolean;
      hasChannels: boolean;
      noUsableTree: boolean;
      halfForm: boolean;
      live: boolean;
    }
  | { kind: 'unreadable'; id: ConversationId; code: string };

/** The census of a set of conversations: counts only, with the ids of the stuck ones capped. */
export type CensusCounts = {
  /** The version the code reads (`FORMAT_VERSION`). */
  latest: number;
  /** The `conversations` folders found; none means the folder given held none. */
  conversationsFolders: number;
  /** Conversations read; those that could not be are `unreadable`. */
  conversations: number;
  /** Entries of a `conversations` folder that are not folders named by a conversation id; not counted above. */
  notFolders: number;
  /** Per version (stamped and inferred) as `{ version, stamped, inferred }`, oldest first. */
  versions: { version: number; stamped: number; inferred: number }[];
  current: number;
  below: number;
  /**
   * Below `latest` and a step that is not optional stops the chain, so the conversation is refused
   * (`not_current`, or `upgrade_failed` for a check that threw): a step with nothing to read, or
   * `checkFailed` for a check that threw, counted in `stuck` and by step in `stuckBefore`.
   * `optionalSkipped` is an optional step that has nothing to read or whose check threw: the
   * conversation opens as it is, so it is not in `stuck`.
   */
  stuck: number;
  checkFailed: number;
  optionalSkipped: number;
  /** Below `latest` with no step stopping the chain among the ones that could be asked. */
  pending: number;
  /** Of the pending ones, how many have a step after one that is still to run that could not be asked. */
  unjudged: number;
  /** The stuck ones by the step they are stuck before, in chain order. */
  stuckBefore: { step: string; count: number }[];
  newer: number;
  unreadableVersionFile: number;
  /** Conversations whose folder could not be read as it is, by a closed code; they are in no count above. */
  unreadable: number;
  unreadableCodes: { code: string; count: number }[];
  withStream: number;
  noUsableTree: number;
  noUsableTreeWithStream: number;
  noUsableTreeWithChannels: number;
  noUsableTreeNothingElse: number;
  halfForms: number;
  live: number;
  /** The ids of the stuck conversations, the first `MAX_LISTED_IDS` of `stuck`. */
  stuckIds: ConversationId[];
  /** The ids of the unreadable conversations, capped the same way. */
  unreadableIds: ConversationId[];
  /** What a read-only look cannot tell (`NOT_CHECKED`): said with every report. */
  notChecked: string[];
};

/** What the tool ends with: the exit code and what it prints. */
export type CensusOutcome = { exitCode: 0 | 2; stdout: string; stderr: string };
