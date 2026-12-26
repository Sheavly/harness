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

/** What a tool says of a call that names where to go in two ways, or in none. */
export const SCROLL_CHOICE_MESSAGE =
  'Give either a direction (with pixels, if you like) or an element reference, not both and not neither.';
export const DRAG_CHOICE_MESSAGE =
  'Give either the reference of the element to drop on, or dx and dy, not both and not neither.';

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
