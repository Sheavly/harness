import { MAX_LINK_URL_CHARS, PLAIN_URL_PATTERN } from '@sheavly/protocol/view/view.constants';
import { isLinkUrl } from '@sheavly/protocol/view/view-link.utils';
import { LABEL_HOST, MAX_LABEL_SCAN_CHARS } from './normalise-markdown.constants.js';

/**
 * The URL when a link run may carry it, else `undefined`: the same allow-list as the wire's link
 * target (`http`, `https` and `mailto`, no whitespace or control character, at most
 * `MAX_LINK_URL_CHARS`). Anything else (`javascript:`, `data:`, a relative path) is not a link,
 * and the caller keeps its text as plain text.
 */
export function safeLinkUrl(url: string): string | undefined {
  if (url.length > MAX_LINK_URL_CHARS || !PLAIN_URL_PATTERN.test(url)) return undefined;

  return isLinkUrl(url) ? url : undefined;
}

/** A host as compared: lower case, without a leading `www.`. */
function comparable(host: string): string {
  return host.toLowerCase().replace(/^www\./, '');
}

/** The host a link goes to: the host of an `http(s)` URL, the domain of a `mailto` address. */
function targetHost(url: string): string | undefined {
  // `new URL` and not the newer `URL.parse`/`URL.canParse`, which older browsers lack.
  let parsed: URL;

  try {
    parsed = new URL(url);
  } catch (caughtError) {
    // `new URL` throws a TypeError for text it cannot read (a url `safeLinkUrl` returned always
    // reads); anything else is not ours to hide.
    if (caughtError instanceof TypeError) return undefined;

    throw caughtError;
  }

  if (parsed.protocol === 'mailto:') return parsed.pathname.split('@')[1];

  return parsed.hostname === '' ? undefined : parsed.hostname;
}

/**
 * The host a link really goes to when its visible text names a different one, else `undefined`:
 * `[https://bank.com](https://evil.com)` shows `bank.com` and goes to `evil.com`, so a reader of
 * the text is told the destination (the caller appends it, unlinked, after the label). Text that
 * names no host, or the same host (with or without `www.`), is left alone. `url` must be one
 * `safeLinkUrl` returned.
 */
export function misleadingTargetHost(params: { label: string; url: string }): string | undefined {
  // Only the start of the text is read: it is untrusted, and a host name is short.
  const named = LABEL_HOST.exec(params.label.slice(0, MAX_LABEL_SCAN_CHARS))?.[1];
  const real = targetHost(params.url);

  if (named === undefined || real === undefined) return undefined;

  return comparable(named) === comparable(real) ? undefined : real.toLowerCase();
}
