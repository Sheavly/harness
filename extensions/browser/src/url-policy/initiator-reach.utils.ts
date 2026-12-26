import { narrower } from './ip-address.utils.js';
import { ALLOWED_PROTOCOLS, INHERITING_DOCUMENTS } from './url-policy.constants.js';
import { classifyHost } from './url-policy.utils.js';
import type { AddressClass } from './url-policy.types.js';

/**
 * How far a document at `url` may reach: its own address class. A document that is not at an http
 * or https address (a `data:` or `blob:` page, the browser's error page, anything that does not
 * parse) has an origin nobody can attribute, and is a public one, so it reaches the least.
 */
function reachOfDocument(url: string): AddressClass {
  if (!URL.canParse(url)) {
    return 'public';
  }

  const parsed = new URL(url);

  if (!ALLOWED_PROTOCOLS.includes(parsed.protocol)) {
    return 'public';
  }

  const host = classifyHost(parsed.hostname.replace(/\.+$/u, ''));

  return 'refusal' in host ? 'public' : host.scope;
}

/**
 * How far a document that has just come to run in some window or frame may reach, or null for one
 * that has no address of its own (an empty frame or window takes its creator's, which is already
 * counted). A document that is not at an http or https address is public.
 */
export function reachOfNewDocument(url: string): AddressClass | null {
  return INHERITING_DOCUMENTS.includes(url) ? null : reachOfDocument(url);
}

/**
 * How far a request may reach when it comes from one of these documents, or from all of them: the
 * narrowest of their reaches, so one public frame among local ones makes the whole group public.
 * An empty frame (`about:blank`, `about:srcdoc`) takes its parent's origin, and its parent is in
 * the group; a group with no document that has an address says nothing, and is public.
 */
export function reachOfDocuments(urls: readonly string[]): AddressClass {
  const addressed = urls.filter((url) => !INHERITING_DOCUMENTS.includes(url));

  if (addressed.length === 0) {
    return 'public';
  }

  return addressed
    .map((url) => reachOfDocument(url))
    .reduce((first, second) => narrower({ first, second }));
}
