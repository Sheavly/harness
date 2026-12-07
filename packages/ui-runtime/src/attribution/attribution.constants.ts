/** What marks the extension a view belongs to: the attribution frame every view is drawn in (spec §8.3). */
export const ATTRIBUTION_MARK = '⬡';

/** Between a view's owner and its title, in the frame line. */
export const TITLE_SEPARATOR = ' — ';

/** The owner name of a view the harness itself placed. */
export const HARNESS_OWNER_NAME = 'harness';

/**
 * Put before an extension's name when that name is the harness's own, so the extension's label
 * can never equal the harness's. Defence in depth: reserving the name in the protocol is the
 * complete fix.
 */
export const EXTENSION_OWNER_PREFIX = 'extension ';
