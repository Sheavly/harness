import { classifyIpAddress, mayReach } from './ip-address.utils.js';
import {
  ALLOWED_PROTOCOLS,
  BLANK_PAGE,
  LAN_NAME_SUFFIXES,
  LOOPBACK_NAME_SUFFIXES,
  MAX_URL_LENGTH,
  REFUSED_NAME_SUFFIXES,
} from './url-policy.constants.js';
import type {
  AddressClass,
  BrowserOrigin,
  HostClass,
  OriginList,
  UrlDecision,
  UrlRefusal,
} from './url-policy.types.js';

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

function isUnder(params: { hostname: string; suffixes: readonly string[] }): boolean {
  return params.suffixes.some(
    (suffix) => params.hostname === suffix || params.hostname.endsWith(`.${suffix}`),
  );
}

/**
 * Where a host (as a parsed URL writes it, an IPv6 one in brackets, no trailing dot) is, and how
 * its addresses are found, or why it is never reached. An address is read from the host itself,
 * as the URL parser wrote it: a decimal, octal or hex spelling of 127.0.0.1 is 127.0.0.1 by then,
 * and an IPv4-mapped IPv6 one is its IPv4 address. A name is classified by what it is called:
 * `localhost` and what is below it are on this machine and need no lookup; `.local`, `.lan`,
 * `.internal`, `.home.arpa`, `.test` and a name with no dot are the local network's and are looked
 * up (every address must be private or loopback); any other name must resolve to public addresses
 * only. What a name resolves to is checked where it is resolved, never here.
 */
export function classifyHost(hostname: string): HostClass {
  const literal = hostname.startsWith('[') ? hostname.slice(1, -1) : hostname;

  // Brackets, or digits and dots only, is an address (the parser has written an IPv4 as four
  // numbers); one that does not read as an address is not one to reach.
  if (hostname.startsWith('[') || /^[\d.]+$/.test(hostname)) {
    const scope = classifyIpAddress(literal);

    return scope === null ? { refusal: 'non-public-address' } : { scope, lookup: 'none' };
  }

  // A host that is nothing (what a lone ideographic full stop leaves) is no machine at all, and
  // would otherwise read as a name with no dot.
  if (hostname === '' || hostname.startsWith('.')) {
    return { refusal: 'invalid-url' };
  }

  if (isUnder({ hostname, suffixes: LOOPBACK_NAME_SUFFIXES })) {
    return { scope: 'loopback', lookup: 'none' };
  }

  if (isUnder({ hostname, suffixes: REFUSED_NAME_SUFFIXES })) {
    return { refusal: 'local-host-name' };
  }

  if (!hostname.includes('.') || isUnder({ hostname, suffixes: LAN_NAME_SUFFIXES })) {
    return { scope: 'lan', lookup: 'private' };
  }

  return { scope: 'public', lookup: 'public' };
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

/** Where a parsed URL is, or why it may not be visited, ignoring the block list and the reach. */
function builtInHost(parsed: URL): HostClass {
  if (!ALLOWED_PROTOCOLS.includes(parsed.protocol)) {
    return { refusal: 'scheme-not-allowed' };
  }

  if (parsed.username || parsed.password) {
    return { refusal: 'credentials-not-allowed' };
  }

  return classifyHost(canonicalHost(parsed));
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
 * only `http` and `https` (and `about:blank`), never a URL with credentials, never an address
 * that is not public, on the local network or on this machine (link-local with the cloud metadata
 * address, carrier-grade NAT, this network, multicast, reserved, and the IPv6 metadata range), and
 * never an origin in `blockedOrigins`, which are canonical origins (see `parseOriginList`) and win
 * over everything. An address as a number, in octal or hex, or as an IPv6 mapped form is read by
 * the URL parser into its real address first, and it is the parsed host that is judged.
 *
 * `reach` is how far whoever asks may reach (`loopback` when the agent itself asks, which is the
 * default; the initiator's for a page): an address further away than that is refused with
 * `address-not-reachable`. A host name that resolves to an address of another class than its name
 * says cannot be seen here: that needs the network, which checks it where it resolves the name.
 *
 * Visit `url` from an allowed decision, never the string that was passed in.
 */
export function decideUrl(params: {
  url: unknown;
  blockedOrigins: readonly string[];
  reach?: AddressClass;
}): UrlDecision {
  const { url, blockedOrigins, reach = 'loopback' } = params;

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
    return { allowed: true, origin: BLANK_PAGE, url: BLANK_PAGE, scope: 'public' };
  }

  const host = builtInHost(parsed);

  if ('refusal' in host) {
    return refuse(host.refusal);
  }

  const origin = originOfParsed(parsed);

  if (blockedOrigins.includes(origin)) {
    return refuse('blocked-origin');
  }

  if (!mayReach({ reach, scope: host.scope })) {
    return refuse('address-not-reachable');
  }

  return { allowed: true, origin, url: addressToVisit(parsed), scope: host.scope };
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
