/** The step's name in reports and logs: never changed. */
export const ITEM_MODEL_FOR_AGENT_CHANNELS_NAME = 'item-model-for-agent-channels';

/** The name of the tree's channel, as the step looks for it: a frozen copy of the live value. */
export const TREE_CHANNEL = 'tree';

/**
 * The `format` an agent channel's `opened` entry names once it is in the item form. A frozen copy
 * of the value the live code writes, so a later change of the live one does not change what this
 * step checks the channels it converted for.
 */
export const ITEM_FORM = 1;
