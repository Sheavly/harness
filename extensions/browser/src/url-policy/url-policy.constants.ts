import type { AddressClass } from './url-policy.types.js';

/** The longest URL, in characters, that is looked at at all. */
export const MAX_URL_LENGTH = 2048;

/** The only page that names no host and may be visited: the empty page. */
export const BLANK_PAGE = 'about:blank';

/** The only schemes a page may be fetched with. */
export const ALLOWED_PROTOCOLS: readonly string[] = ['http:', 'https:'];

/**
 * Documents that have no address of their own and take the origin of the one that made them (a
 * frame that has not loaded one yet has an empty one).
 */
export const INHERITING_DOCUMENTS: readonly string[] = ['', 'about:blank', 'about:srcdoc'];

/**
 * How far each class of address is from the public internet: a request reaches an address when the
 * rank of its class is not above the rank of its initiator's reach.
 */
export const SCOPE_RANK: Readonly<Record<AddressClass, number>> = {
  public: 0,
  lan: 1,
  loopback: 2,
};

/**
 * Names on this machine: the name itself and everything below it. They are never looked up: a
 * connection to one goes to the loopback addresses.
 */
export const LOOPBACK_NAME_SUFFIXES: readonly string[] = ['localhost'];

/**
 * Names that are the local network's: everything below them, and a name with no dot at all (which
 * resolves through the machine's own search domains). They are looked up, and every address they
 * have must be a private or loopback one.
 */
export const LAN_NAME_SUFFIXES: readonly string[] = [
  'local',
  'lan',
  'internal',
  'home.arpa',
  'test',
];

/**
 * Names that look local but name no machine this extension can say is the user's: refused, and
 * never looked up.
 */
export const REFUSED_NAME_SUFFIXES: readonly string[] = [
  'localdomain',
  'intranet',
  'corp',
  'home',
  'private',
];

/**
 * The IPv4 ranges that are not the public internet, as `[first address, prefix length]`: this
 * network (0/8), private (10/8, 172.16/12, 192.168/16), carrier-grade NAT (100.64/10, which holds
 * a cloud's metadata address 100.100.100.200), loopback
 * (127/8), link-local with the cloud metadata address (169.254/16), protocol assignments
 * (192.0.0/24), documentation (192.0.2/24, 198.51.100/24, 203.0.113/24), 6to4 relays
 * (192.88.99/24), benchmarking (198.18/15), multicast (224/4) and reserved with the broadcast
 * address (240/4).
 */
export const IPV4_NON_PUBLIC: readonly (readonly [number, number])[] = [
  [0x00000000, 8],
  [0x0a000000, 8],
  [0x64400000, 10],
  [0x7f000000, 8],
  [0xa9fe0000, 16],
  [0xac100000, 12],
  [0xc0000000, 24],
  [0xc0000200, 24],
  [0xc0586300, 24],
  [0xc0a80000, 16],
  [0xc6120000, 15],
  [0xc6336400, 24],
  [0xcb007100, 24],
  [0xe0000000, 4],
  [0xf0000000, 4],
];

/** The IPv4 loopback range, 127/8. */
export const IPV4_LOOPBACK: readonly [number, number] = [0x7f000000, 8];

/** The private IPv4 ranges a local network uses: 10/8, 172.16/12 and 192.168/16. */
export const IPV4_LAN: readonly (readonly [number, number])[] = [
  [0x0a000000, 8],
  [0xac100000, 12],
  [0xc0a80000, 16],
];
