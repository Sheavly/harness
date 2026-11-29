/**
 * The steps of a replacement, in the order they happen: each new log is written to a temporary
 * file (`write_temp`, once for each channel), the marker is made (`marker`), then each channel has
 * its original moved aside (`move_original`) and its new log renamed into place (`rename_temp`),
 * then each channel's stale index and full marker are removed (`remove_index`), and the marker is
 * removed last (`remove_marker`).
 */
export type MigrationStep =
  'write_temp' | 'marker' | 'move_original' | 'rename_temp' | 'remove_index' | 'remove_marker';

/**
 * Called before each step, with the channel it is for (none for `marker` and `remove_marker`). A
 * step that throws fails as if the disk had; one that never settles is a process that died there.
 * It is for a test to play a failure at each step: a store takes none.
 */
export type MigrationStepHook = (params: {
  step: MigrationStep;
  channel: string | undefined;
}) => Promise<void> | void;

/**
 * Runs `change`, which replaces a channel's files, with nothing of that channel read or written
 * meanwhile, and makes the channel forget what it kept of them when it is done, even if it failed.
 */
export type ChannelFilesSwap = (params: {
  channel: string;
  change: () => Promise<void>;
}) => Promise<void>;

/** What a replacement has done so far, for what a failure must undo. */
export type MigrationProgress = {
  /** The first original was moved: from here a failure leaves the marker for a redo. */
  moved: boolean;
  /** The folder of the originals was made by this replacement, so it is the one to take away. */
  madeOriginals: boolean;
};

/** Where one channel's files are, in a migration. */
export type ChannelPaths = {
  /** `channels/<channel>.jsonl`. */
  live: string;
  /** `channels/<channel>.replace`: the new log, until it is renamed into place. */
  temp: string;
  /** `channels.before-items/<channel>.jsonl`: where the original is kept. */
  original: string;
  /** `channels/<channel>.idx` and `channels/<channel>.full`: what the old log left beside it. */
  index: string;
  full: string;
};
