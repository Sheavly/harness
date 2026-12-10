/**
 * The version at which a conversation has the channels and the tree the stored migration gives it
 * (`POST /stored-conversations/:id/migrate`, `sheavly conversations migrate`). The upgrade steps from
 * this version on (the item form of the agent channels, the rename of an older index's `mode`, and the
 * version stamp of a conversation that was already whole) are not what that command reports: it answers `migrated` only for a conversation
 * the chain gave its channels or its tree, so a conversation that already had them stays `has_channels`
 * and the command's lines are what they were.
 */
export const CHANNEL_LAYOUT_VERSION = 2;
