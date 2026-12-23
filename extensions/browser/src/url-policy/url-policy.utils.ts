import { isPublicIpv4, isPublicIpv6 } from './ip-address.utils.js';
import {
  ALLOWED_PROTOCOLS,
  BLANK_PAGE,
  LOCAL_HOST_SUFFIXES,
  MAX_URL_LENGTH,
} from './url-policy.constants.js';
import type { BrowserOrigin, OriginList, UrlDecision, UrlRefusal } from './url-policy.types.js';

/**
 * A space, control or format character, a line separator or a backslash anywhere in the text. A
 * browser reads such a URL differently from the way a parser does (it strips some characters and
 * turns a backslash into a slash), so it is refused rather than interpreted.
 */
function hasAmbiguousCharacter(text: string): boolean {
  return /[\p{Z}\p{C}\\]/u.test(text);
}

function withoutTrailingDots(hostname: string): string {
  let host = hostname;

  while (host.endsWith('.')) {
    host = host.slice(0, -1);
  }

  return host;
}

function isLocalName(hostname: string): boolean {
  if (!hostname.includes('.')) {
    return true;
  }

  return LOCAL_HOST_SUFFIXES.some(
    (suffix) => hostname === suffix || hostname.endsWith(`.${suffix}`),
  );
}

/** Why a host (as a parsed URL writes it, an IPv6 one in brackets) may not be visited, or null. */
function hostRefusal(hostname: string): UrlRefusal | null {
  if (hostname.startsWith('[')) {
    return isPublicIpv6(hostname.slice(1, -1)) ? null : 'non-public-address';
  }

  // Digits and dots only is an IPv4 address (the parser has written it as four numbers); one
  // that does not read as four numbers is not public either.
  if (/^[\d.]+$/.test(hostname)) {
    return isPublicIpv4(hostname) ? null : 'non-public-address';
  }

  return isLocalName(hostname) ? 'local-host-name' : null;
}

/** The host with no trailing dot, so `example.com.` and `example.com` are one origin. */
function canonicalHost(parsed: URL): string {
  return withoutTrailingDots(parsed.hostname);
}

function originOfParsed(parsed: URL): BrowserOrigin {
  const port = parsed.port ? `:${parsed.port}` : '';

  return `${parsed.protocol}//${canonicalHost(parsed)}${port}`;
}

function refuse(reason: UrlRefusal): UrlDecision {
  return { allowed: false, reason };
}

/** Why a parsed URL may not be visited, ignoring the block list, or null. */
function builtInRefusal(parsed: URL): UrlRefusal | null {
  if (!ALLOWED_PROTOCOLS.includes(parsed.protocol)) {
    return 'scheme-not-allowed';
  }

  if (parsed.username || parsed.password) {
    return 'credentials-not-allowed';
  }

  return hostRefusal(canonicalHost(parsed));
}

/** The address to visit for an allowed URL: the parsed form, no fragment, no trailing dot. */
function addressToVisit(parsed: URL): string {
  const visit = new URL(parsed.href);

  visit.hostname = canonicalHost(parsed);
  visit.hash = '';

  return visit.href;
}

/**
 * Decides whether the browser may visit `url`. It never throws and never touches the network:
 * only `http` and `https` (and `about:blank`), never a URL with credentials, never a host that is
 * local or private by name or by address (an IPv4 written as a number, in octal or hex, or as an
 * IPv6 mapped form is read by the URL parser into its real address first), and never an origin
 * in `blockedOrigins`, which are canonical origins (see `parseOriginList`) and win over
 * everything. A host name that resolves to a private address cannot be seen here: that needs the
 * network.
 *
 * Visit `url` from an allowed decision, never the string that was passed in.
 */
export function decideUrl(params: {
  url: unknown;
  blockedOrigins: readonly string[];
}): UrlDecision {
  const { url, blockedOrigins } = params;

  if (typeof url !== 'string' || url.length === 0 || hasAmbiguousCharacter(url)) {
    return refuse('invalid-url');
  }

  if (url.length > MAX_URL_LENGTH) {
    return refuse('url-too-long');
  }

  if (!URL.canParse(url)) {
    return refuse('invalid-url');
  }

  const parsed = new URL(url);

  if (parsed.href === BLANK_PAGE) {
    return { allowed: true, origin: BLANK_PAGE, url: BLANK_PAGE };
  }

  const refusal = builtInRefusal(parsed);

  if (refusal) {
    return refuse(refusal);
  }

  const origin = originOfParsed(parsed);

  if (blockedOrigins.includes(origin)) {
    return refuse('blocked-origin');
  }

  return { allowed: true, origin, url: addressToVisit(parsed) };
}

/**
 * The canonical origin an origin setting entry stands for, or null when it is not exactly an
 * origin: `http` or `https`, a host, an optional port, and nothing after it (no path, query,
 * fragment or credentials).
 */
function originOfEntry(entry: string): BrowserOrigin | null {
  if (hasAmbiguousCharacter(entry) || entry.length > MAX_URL_LENGTH || !URL.canParse(entry)) {
    return null;
  }

  const parsed = new URL(entry);
  const bare = parsed.pathname === '/' && !entry.includes('?') && !entry.includes('#');

  if (!bare || !ALLOWED_PROTOCOLS.includes(parsed.protocol) || parsed.username || parsed.password) {
    return null;
  }

  return originOfParsed(parsed);
}

/**
 * Reads an origin setting (`browser.allowed-origins`, `browser.blocked-origins`) into canonical
 * origins, so `HTTPS://Example.com:443/` and `https://example.com` are one entry. An entry that
 * is not an origin is dropped and counted in `rejected`: the caller must report it, because a
 * dropped allow entry only costs the user a question, but a dropped block entry blocks nothing.
 */
export function parseOriginList(entries: readonly string[]): OriginList {
  const origins: BrowserOrigin[] = [];
  let rejected = 0;

  for (const entry of entries) {
    const origin = originOfEntry(entry);

    if (origin) {
      origins.push(origin);
    } else {
      rejected += 1;
    }
  }

  return { origins, rejected };
}
