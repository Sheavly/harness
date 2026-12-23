import type { RequestGuard } from './browser-driver.types.js';

/** One request on the network, as the browser made it (its cookies added by the caller). */
export type HopRequest = {
  url: string;
  method: string;
  headers: Readonly<Record<string, string>>;
  body: Uint8Array | null;
};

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
  | { kind: 'redirect'; to: string };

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
  /** A navigation is never followed here: its redirect goes back to the driver. */
  navigation: boolean;
  /** The navigation is of a frame inside the page, not of the page. */
  subframe?: boolean;
  /** The address of the page that made the request, for the guard. */
  top?: string;
  guard: RequestGuard;
  fetchHop: (request: HopRequest) => Promise<HopResponse>;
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
