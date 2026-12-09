/** The step's name in reports and logs: never changed. */
export const TREE_FOR_CHANNELS_NAME = 'tree-for-channels';

/**
 * The name of the tree's channel as the step writes it and looks for it. A frozen copy of the value
 * the live code holds, so a later rename of the live one does not change what this step checks for.
 */
export const TREE_CHANNEL = 'tree';
