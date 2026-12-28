import type { VisitRefusal } from '../approval/origin-approvals.types.js';

/** What a tool says when a page was not visited, by why. Fixed: no address, no setting, no page text. */
export const REFUSAL_MESSAGES: Record<VisitRefusal, string> = {
  'invalid-url': 'That is not an address the browser can visit.',
  'url-too-long': 'That address is too long to visit.',
  'scheme-not-allowed': 'Only http and https pages can be visited.',
  'credentials-not-allowed': 'An address with a user name or password is not visited.',
  'local-host-name': 'That host name is not one that can be visited.',
  'non-public-address':
    'That address is never visited: it is link-local, a cloud metadata, shared, reserved or not an address of a machine.',
  'address-not-reachable':
    'A web page cannot reach an address on this machine or its network from where it is: it was not visited.',
  'blocked-origin': 'This website is blocked in the settings and is not visited.',
  'approval-denied': 'The user did not allow this website for this session. Do not try it again.',
  'approval-unavailable': 'No one could be asked about this website, so it was not visited.',
  'third-party-blocked': 'This request was blocked: it is for a website other than the page.',
};

/** What a tool says of a call that aims at an element and a point, or at neither. */
export const TARGET_MESSAGE =
  'Aim at an element with ref, or at a point with x and y, not both and not neither.';

/** What a tool says of an action given fields it needs and does not have, or fields it does not take. */
export const ACTION_INPUT_MESSAGE =
  'That action is missing a field it needs, or was given one it does not take. See the description of the tool.';

/** What a tool says of a call that names an option in two ways, or in none. */
export const SELECT_CHOICE_MESSAGE =
  'Give either the value or the label of the option, not both and not neither.';

/** What a tool says of a key it does not press. */
export const KEY_REFUSED_MESSAGE =
  'That key is not pressed. Allowed: Tab, Enter, Escape, Space, Backspace, Delete, the arrows, PageUp, PageDown, Home, End, one letter or digit, Shift with any of them, and Control or Meta with a, z or y (select all, undo, redo). Holding a key down takes one of these keys or Shift, never Control, Meta or Alt. Shortcuts of the browser itself are refused: a new window or tab, developer tools, print, save, open a file, downloads, history, the address bar, reload, and copy, cut and paste of the system clipboard.';

/** The one modifier that may be held down, and the keys that may be held: Control, Meta and Alt never. */
export const HOLDABLE_MODIFIER = 'Shift';

/** The keys that are named, and the only ones that are not one letter or digit. */
export const NAMED_KEYS: readonly string[] = [
  'Tab',
  'Enter',
  'Escape',
  'Space',
  'Backspace',
  'Delete',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'PageUp',
  'PageDown',
  'Home',
  'End',
];

/** One letter or digit, which a key may be besides the named ones. */
export const PLAIN_KEY = /^[A-Za-z0-9]$/u;

/** The modifiers a key may be pressed with. */
export const KEY_MODIFIERS: readonly string[] = ['Control', 'Meta', 'Alt', 'Shift'];

/** The only keys that may be pressed with Control or Meta: select all, undo and redo. */
export const EDIT_SHORTCUT_KEYS: readonly string[] = ['a', 'z', 'y'];

/** The longest key a tool takes, as it is written (`Control+Shift+ArrowRight` is 25). */
export const MAX_KEY_LENGTH = 40;

/** What a tool says of a call that names no size, neither of its own nor by a preset. */
export const DEVICE_MESSAGE = 'Give a width and a height, or a preset (phone, tablet or desktop).';

/** The presets of `browser_resize`: what a phone, a tablet and a desktop are, which the other fields change. */
export const DEVICE_PRESETS = {
  phone: { width: 390, height: 844, touch: true, mobile: true, deviceScaleFactor: 3 },
  tablet: { width: 820, height: 1180, touch: true, mobile: true, deviceScaleFactor: 2 },
  desktop: { width: 1280, height: 800, touch: false, mobile: false, deviceScaleFactor: 1 },
} as const;

/** What `browser_history` says of each move it made. */
export const HISTORY_DONE = {
  back: 'Went back one page.',
  forward: 'Went forward one page.',
  reload: 'The page is loaded again.',
} as const;

/** The fields every action that aims at something takes. */
export const AIM_FIELDS: readonly string[] = ['action', 'ref', 'x', 'y'];

/** The most time, in milliseconds, a text may take to type key by key: a call has less than that to run in. */
export const MAX_TYPING_MS = 10_000;

/** What a tool says of a text that would take longer than that to type at the delay asked. */
export const TYPING_TIME_MESSAGE =
  'That text would take too long to type at that delay: at most 10 seconds, the number of characters times delay_ms. Type it in parts or with a shorter delay.';

/** What a tool says of a failure it has no sentence for: the library's own text is never shown. */
export const ACTION_FAILED_MESSAGE = 'The browser action failed.';

/** What a tool says when it needs the browser and none is open. */
export const NOT_OPEN_MESSAGE = 'No browser is open. Open one with browser_open.';

/** The longest address a tool takes, as the URL policy does. */
export const MAX_URL_INPUT = 2048;

/** The most text one browser_type call may type. */
export const MAX_TYPED_CHARACTERS = 5000;

/** What a location line says when the last navigation ended on the browser's error page. */
export const NOT_LOADED_NOTE = '(the last navigation did not load a page)';

/** The most characters of a title or an address a tool prints. */
export const MAX_LINE_CHARACTERS = 300;

/** How many bytes more than the limit are read, to know whether the limit cut the text. */
export const CUT_PROBE_BYTES = 4;

/**
 * The most a byte of a page can grow to once its tags are swapped: `<` is one byte and its
 * replacement three. The limit is on the text as the model gets it, so that much more is read.
 */
export const ESCAPE_GROWTH_FACTOR = 3;
