import type { NewChannel } from '@sheavly/core/store/store.types';
import type { DropReason } from '../migration.types.js';
import type { BuildProblem } from './pre-channel.types.js';

/** The channels and what was found while building them. */
export type PreChannelSet = {
  /** The tree first, then the nodes with a parent before the children it spawned. For `createChannels`. */
  channels: NewChannel[];
  /** What was found; complete once every channel's entries were read to their end. */
  report: () => PreChannelReport;
};

/** How many entries a channel was expected to have and was built with. */
export type ChannelCount = {
  channel: string;
  /** `tree`, or the node's kind. */
  kind: string;
  /** What the plan expected, when it can say (the tree, a command, a service); none for an agent's. */
  expected: number | undefined;
  /** What the builder yielded. */
  written: number;
};

/**
 * What the builders found, complete once every channel was read to its end. It holds counts and
 * kinds only: never a title, a prompt, a path or any text of the conversation.
 */
export type PreChannelReport = {
  /** Every channel was read to its end and no problem makes the transcript wrong. */
  ok: boolean;
  /** Every channel's entries were read to their end. */
  complete: boolean;
  /** One for each channel that was read, the tree first. */
  channels: ChannelCount[];
  /** Nodes closed as `lost` because the stream never saw them end. */
  lostNodes: number;
  /** Prompts whose text cannot be told from the history for certain, so the run says none. */
  unjoinedPrompts: number;
  /**
   * Prompts joined to their run by the time of the message, not by its id. Informational: it is no
   * problem and never fails `ok`, so a host can log how many prompts were joined by time.
   */
  windowJoined: number;
  /** Children whose `spawnedAt` the parent's new log cannot place. */
  unmapped: number;
  /** Passes over the stream or the history that could not be read. */
  unreadable: number;
  /** Approvals in the stream that are not on the migrated tree. */
  approvalsOmitted: number;
  /** Entries the transforms left out of the agent channels, by reason. */
  dropped: Readonly<Record<DropReason, number>>;
  /**
   * Stream entries the reader left out, by the event type it names each by (a schema identifier,
   * or `(other)`), at most 20 labels. A kind the migration needs (a `usage`, a `done`) shows here.
   */
  skippedByType: Readonly<Record<string, number>>;
  /** Every problem, a kind and a count each. */
  problems: BuildProblem[];
};
