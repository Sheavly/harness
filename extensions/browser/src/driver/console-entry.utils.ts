import { ADDRESS_IN_TEXT, MAX_CONSOLE_TEXT, MAX_CONSOLE_URL } from './driver.constants.js';

/**
 * `text` as the console shows it: every address in it without its query, its fragment or a user
 * name (a message of the browser about a blocked request holds the whole address, and a page may
 * log one), then cut to the most a part of an entry holds, so a page cannot fill the ring with one
 * line. Only the first part is read, so a text of any length costs the same.
 */
export function cutText(text: string): string {
  const read = text.slice(0, MAX_CONSOLE_TEXT * 4).replace(ADDRESS_IN_TEXT, shownAddress);

  return read.length > MAX_CONSOLE_TEXT ? `${read.slice(0, MAX_CONSOLE_TEXT)}…` : read;
}

/**
 * An address as the console shows it: its origin and path, never its query, its fragment or a user
 * name (any of them can hold what the page keeps secret), and cut. What is not an address is not
 * shown at all.
 */
export function shownAddress(url: string): string {
  if (!URL.canParse(url)) {
    return 'unknown address';
  }

  const parsed = new URL(url);
  const shown = `${parsed.protocol}//${parsed.host}${parsed.pathname}`;

  return shown.length > MAX_CONSOLE_URL ? `${shown.slice(0, MAX_CONSOLE_URL)}…` : shown;
}

/** How a request failed, in the only two words that are told: the library's text is not. */
export function failureKind(errorText: string | undefined): 'blocked' | 'failed' {
  return errorText?.includes('ERR_BLOCKED_BY_CLIENT') ? 'blocked' : 'failed';
}
