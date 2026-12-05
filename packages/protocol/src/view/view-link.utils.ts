import {
  LINK_PERCENT_CONTROL_PATTERN,
  LINK_URL_PREFIX_PATTERN,
  URL_PROTOCOL_PATTERN,
} from './view.constants.js';

/**
 * Whether `value` is a URL a link may hold: it starts as `LINK_URL_PREFIX_PATTERN` says, holds no
 * percent-encoded control character (`%0D%0A` would inject a header into a `mailto:`), parses as
 * a URL, and its scheme is `http`, `https` or `mailto`. It judges the text as written, never a
 * normalised copy: `z.url()` would strip a tab or newline inside the URL, and the stored text would
 * then differ from what was checked. It does not judge the host: see "Links" in docs/view.md.
 */
export function isLinkUrl(value: string): boolean {
  if (LINK_PERCENT_CONTROL_PATTERN.test(value)) return false;

  if (!LINK_URL_PREFIX_PATTERN.test(value) || !URL.canParse(value)) return false;

  return URL_PROTOCOL_PATTERN.test(new URL(value).protocol.slice(0, -1));
}
