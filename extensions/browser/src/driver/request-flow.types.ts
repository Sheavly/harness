import type { AddressClass } from '../url-policy/url-policy.types.js';
import type { RequestGuard } from './browser-driver.types.js';
import type { FetchContext } from './fetch-rules.types.js';

/** One request on the network, as the browser made it (its cookies added by the caller). */
export type HopRequest = {
  url: string;
  method: string;
  headers: Readonly<Record<string, string>>;
  body: Uint8Array | null;
};

/** A request as it is sent: with how far the chain it belongs to may reach, for the network to hold to. */
export type HopSend = HopRequest & { reach: AddressClass };

/** What the network answered, decoded, with its cookies and redirect apart from the headers. */
export type HopResponse = {
  status: number;
  headers: Readonly<Record<string, string>>;
  setCookies: readonly string[];
  location: string | null;
  body: Uint8Array;
};

/**
 * What to do with one request of the browser: give it a response, refuse it, or (for a
 * navigation) send it to another address, which the driver visits again through the guard.
 */
export type FlowOutcome =
  | { kind: 'response'; response: HopResponse }
  | { kind: 'refused' }
  | { kind: 'redirect'; to: string; reach: AddressClass };

/** A cookie to keep in the browser: always one of the host that set it, as `Domain` is ignored. */
export type StoredCookie = {
  name: string;
  value: string;
  domain: string;
  path: string;
  /** Seconds since the epoch, or -1 for a cookie that ends with the session. */
  expires: number;
  httpOnly: boolean;
  secure: boolean;
  sameSite: 'Strict' | 'Lax' | 'None';
};

/** What serving a request needs. */
export type ServeParams = {
  request: HopRequest;
  /**
   * What the route showed of the request: which document made it, whether it is in CORS mode,
   * and the cookies the browser itself would send. The rules of the Fetch standard are held to
   * from it: a response of another origin is read only when the server allows it, and cookies go
   * only where the browser would send them.
   */
  context: FetchContext;
  /** A navigation is never followed here: its redirect goes back to the driver. */
  navigation: boolean;
  /** The navigation is of a frame inside the page, not of the page. */
  subframe?: boolean;
  /** The address of the page that made the request, for the guard. */
  top?: string;
  /** How far whoever made the request may reach; each hop narrows it to its own address's scope. */
  reach: AddressClass;
  guard: RequestGuard;
  fetchHop: (request: HopSend) => Promise<HopResponse>;
  maxHops: number;
  /** Headers to add to a request just before it is sent (the browser's cookies for that URL). */
  withCookies: (url: string) => Promise<Readonly<Record<string, string>>>;
  /**
   * Keeps the cookies a redirect response set before the redirect is followed: the browser never
   * sees that response, so it cannot keep them itself. Not called for a response that is not a
   * redirect, which the browser gets whole.
   */
  storeCookies: (params: { url: string; setCookies: readonly string[] }) => Promise<void>;
};
