/** The most panels `/views` lists; the rest are counted (`… N more`) and still drawn by number or key. */
export const PANELS_LISTED_MAX = 50;

/** The most cells one entry of the list takes before its key: `N. ⬡ owner — title`. */
export const PANEL_ENTRY_CELLS = 100;

/** The most cells the key at the end of an entry takes. */
export const PANEL_KEY_CELLS = 40;

/** The most cells of what the user typed that a refusal repeats. */
export const PANEL_TARGET_CELLS = 40;

/** What `/views` says when there is no panel. */
export const NO_PANELS_SAID = 'No panels.';

/** The dim line under a panel drawn on demand: it is as the panel was, not live. */
export const PANEL_SNAPSHOT_NOTE = '(as the panel is now, not live; /views <n> draws it again)';

/** The line under the list and a drawn panel once the views feed is lost: what they show is the last it said. */
export const PANELS_LOST_NOTE = '(the views feed was lost: this may be out of date)';

/** What stands between an extension's name and a panel's key, as typed. */
export const PANEL_TARGET_SEPARATOR = '/';
