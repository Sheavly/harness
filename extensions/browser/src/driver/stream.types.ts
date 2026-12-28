import type { Readable } from 'node:stream';
import type { AddressClass } from '../url-policy/url-policy.types.js';
import type { GuardVerdict, NetworkAccess } from './browser-driver.types.js';
import type { FetchContext } from './fetch-rules.types.js';

/** What the proxy may do for one request of the browser, decided by the route before it was made. */
export type StreamTicket = {
  /** What the browser asks the proxy for: the method and the whole address, as it will write them. */
  method: string;
  url: string;
  /** The address the guard allowed, which is the one fetched, not the one the browser wrote. */
  target: string;
  /** What the route showed of the request: the rules of the Fetch standard are held to from it. */
  context: FetchContext;
  /** How far whoever made the request may reach: every hop of a redirect is held to it. */
  reach: AddressClass;
  /** Where the first address is, which narrows what the next hop of a redirect may reach. */
  scope: AddressClass;
  /** The page the request belongs to: a ticket is good only while that page is current. */
  owner: object;
  /** Puts an address, the first and each redirect hop, to the guard with what the request was. */
  decide: (hop: { url: string; reach: AddressClass }) => Promise<GuardVerdict>;
};

/** What the proxy needs from the browser it serves. */
export type StreamProxyOptions = {
  network: NetworkAccess;
  limits: { maxResponseBytes: number; requestTimeoutMs: number };
  /** How long a response may be silent before it is closed; the proxy's own limit when none. */
  idleMs?: number | undefined;
  /** Whether `owner` is still a current page: a retired or closed one is not. */
  isCurrent: (owner: object) => boolean;
  /** The cookies the browser holds for an address, as a header to add. */
  withCookies: (url: string) => Promise<Readonly<Record<string, string>>>;
  /** Keeps the cookies a redirect response set, which the browser never sees. */
  storeCookies: (params: { url: string; setCookies: readonly string[] }) => Promise<void>;
};

/** The answer to a request, as it is given to the browser: a status, headers and a body to read. */
export type StreamedResponse = {
  status: number;
  headers: Record<string, string | string[]>;
  body: Readable;
  /** Frees the connection; called once the body has ended or failed. */
  release: () => Promise<void>;
};

/** One stream that is open: what ends it. */
export type ActiveStream = {
  owner: object;
  end: () => void;
};
