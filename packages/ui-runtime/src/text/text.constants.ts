/** What marks the extension a view belongs to: the attribution frame every view is drawn in (spec §8.3). */
export const ATTRIBUTION_MARK = '⬡';

/** Between a view's owner and its title, in the frame line. */
export const TITLE_SEPARATOR = ' — ';

/** Between two views, and between two surfaces, in the text of a surface. */
export const BLOCK_SEPARATOR = '\n\n';

/** Between the parts of a status line: a UI draws a stack on the status line joined by this (spec §8.1). */
export const STATUS_SEPARATOR = '  ';

/** The order the surfaces are written in: what the user reads first to what is always in view. */
export const TEXT_SURFACE_ORDER = ['transcript', 'panel', 'notification', 'status'] as const;
