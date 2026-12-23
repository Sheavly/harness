import { escapedLine, escapeTags } from '@sheavly/core/text/text.utils';
import type { PageLocation } from '../driver/browser-driver.types.js';
import { cleanPageText, truncateUtf8 } from '../driver/page-text.utils.js';
import {
  CUT_PROBE_BYTES,
  ESCAPE_GROWTH_FACTOR,
  MAX_LINE_CHARACTERS,
  NOT_LOADED_NOTE,
} from './browser-tools.constants.js';
import { PAGE_CONTENT_NOTICE } from './browser-tools.prompt.js';

/** How many bytes of a page to ask the browser for, so that the limit applies to what is shown. */
export function bytesToRead(maxBytes: number): number {
  return maxBytes * ESCAPE_GROWTH_FACTOR + CUT_PROBE_BYTES;
}

/**
 * What a page wrote as the body of a tool result: its hidden and control characters removed, every
 * tag swapped, and only then cut to `maxBytes`, so the result is never longer than the limit
 * however many `<` the page holds. `cut` says the page had more than was shown, whether this cut
 * it or the browser did when it was asked for `read` bytes (a text that fills them was cut).
 */
export function bodyOf(params: { raw: string; maxBytes: number }): { text: string; cut: boolean } {
  const { raw, maxBytes } = params;
  const escaped = escapeTags(cleanPageText(raw));
  const cutHere = Buffer.byteLength(escaped, 'utf8') > maxBytes;
  const cutByBrowser = Buffer.byteLength(raw, 'utf8') >= bytesToRead(maxBytes) - CUT_PROBE_BYTES;

  return {
    text: cutHere ? truncateUtf8({ text: escaped, maxBytes }) : escaped,
    cut: cutHere || cutByBrowser,
  };
}

/** A page's title or address as one line of our own: no tag, no section, no hidden character. */
function oneLineOf(text: string): string {
  return escapedLine(text).slice(0, MAX_LINE_CHARACTERS);
}

/** Where the page is, as lines of a tool result; the page wrote both, so both are escaped. */
function locationLines(location: PageLocation): string[] {
  if (location.url.startsWith('chrome-error:')) {
    return [`URL: ${NOT_LOADED_NOTE}`];
  }

  return [`Page: ${oneLineOf(location.title)}`, `URL: ${oneLineOf(location.url)}`];
}

/** The result of an action that shows no page text (a click, a typed text, a visit). */
export function describeAction(params: { done: string; location: PageLocation }): string {
  return [params.done, ...locationLines(params.location), PAGE_CONTENT_NOTICE].join('\n');
}

/**
 * The result of a tool that reads the page: where it is, whether the limit cut it, the notice that
 * what follows is data, and then the body, which `bodyOf` made (its tags swapped, so it cannot
 * close or open anything of the harness's, and within the limit).
 */
export function describePage(params: {
  location: PageLocation;
  body: string;
  cut: boolean;
  maxBytes: number;
}): string {
  const { location, body, cut, maxBytes } = params;

  return [
    ...locationLines(location),
    ...(cut ? [`Truncated: the page is longer than ${maxBytes} bytes`] : []),
    PAGE_CONTENT_NOTICE,
    '',
    body,
  ].join('\n');
}
