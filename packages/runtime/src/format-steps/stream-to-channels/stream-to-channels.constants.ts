/** The step's name in reports and logs: never changed. */
export const STREAM_TO_CHANNELS_NAME = 'stream-to-channels';

/**
 * The name of the tree's channel as the step writes it. A frozen copy of the value the live code
 * holds, so a later rename of the live one does not change what this step checks for.
 */
export const WRITTEN_TREE_CHANNEL = 'tree';

/** The type of the first entry of every channel the step writes. */
export const WRITTEN_OPENING_TYPE = 'opened';
