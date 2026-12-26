import { MAX_CONSOLE_TEXT, MAX_CONSOLE_URL } from './driver.constants.js';

/** `text` cut to the most a part of an entry holds, so a page cannot fill the ring with one line. */
export function cutText(text: string): string {
  return text.length > MAX_CONSOLE_TEXT ? `${text.slice(0, MAX_CONSOLE_TEXT)}…` : text;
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
