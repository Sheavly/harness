/**
 * The steps of creating a channel set, in the order they happen: every channel is written to the
 * staging folder (`write`, once for each channel), the staged logs are read back and checked
 * (`verify`), the staging folder is renamed to `channels` (`commit`), and the conversation's folder
 * is synced (`sync`), which is after the commit point: the set stays whatever it does.
 */
export type ChannelSetStep = 'write' | 'verify' | 'commit' | 'sync';

/**
 * Called before each step, with the channel it is for (none for `verify`, `commit` and `sync`). A step
 * that throws fails as if the disk had. It is for a test to play a failure or to change what was
 * staged: a store gives none.
 */
export type ChannelSetStepHook = (params: {
  step: ChannelSetStep;
  channel: string | undefined;
}) => Promise<void> | void;

/** What one staged channel was written as, said by the entries it was given. */
export type StagedChannel = {
  channel: string;
  file: string;
  /** How many entries were written. */
  count: number;
  /** The cursor of the last one. */
  last: string;
  /** The bytes of the file. */
  bytes: number;
};
