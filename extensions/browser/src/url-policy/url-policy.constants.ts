/** The longest URL, in characters, that is looked at at all. */
export const MAX_URL_LENGTH = 2048;

/** The only page that names no host and may be visited: the empty page. */
export const BLANK_PAGE = 'about:blank';

/** The only schemes a page may be fetched with. */
export const ALLOWED_PROTOCOLS: readonly string[] = ['http:', 'https:'];

/**
 * Host names that never leave the local machine or network: the name itself and everything below
 * it is refused. A name with no dot at all is refused as well, since it resolves through the
 * machine's own search domains.
 */
export const LOCAL_HOST_SUFFIXES: readonly string[] = [
  'localhost',
  'local',
  'internal',
  'lan',
  'home.arpa',
  'localdomain',
  'intranet',
  'corp',
  'home',
  'private',
];

/**
 * The IPv4 ranges that are not the public internet, as `[first address, prefix length]`: this
 * network (0/8), private (10/8, 172.16/12, 192.168/16), carrier-grade NAT (100.64/10), loopback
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
