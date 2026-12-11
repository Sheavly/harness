/** Between two views, and between two surfaces, in the text of a surface. */
export const BLOCK_SEPARATOR = '\n\n';

/** Between the parts of a status line: a UI draws a stack on the status line joined by this (spec §8.1). */
export const STATUS_SEPARATOR = '  ';

/** The last line of a bound log whose source failed: plain words, since the text has no styles. */
export const LIVE_FAILED_NOTE = '(source failed)';

/** The order the surfaces are written in: what the user reads first to what is always in view. */
export const TEXT_SURFACE_ORDER = ['transcript', 'panel', 'notification', 'status'] as const;
