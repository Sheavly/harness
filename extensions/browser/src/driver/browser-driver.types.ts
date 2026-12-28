import type { Socket } from 'node:net';
import type { Dispatcher } from 'undici';
import type { AddressClass } from '../url-policy/url-policy.types.js';

/**
 * What a request is for: a navigation (the document of the page itself) may be asked about, the
 * document of a frame in it (`frame`) is held to the same rule outside strict mode, and the rest
 * (scripts, images, fetches) never is.
 */
export type RequestKind = 'navigation' | 'frame' | 'subresource';

/**
 * One request the page wants to make, before anything is sent. `top` is the address of the page
 * (its main frame) that made it, when there is one: what strict mode measures a request against.
 * `reach` is how far whoever made it may reach: the narrowest of the documents that could have, and
 * of the redirects it came through. A request with none is a public page's.
 */
export type GuardRequest = {
  url: string;
  kind: RequestKind;
  top?: string;
  reach?: AddressClass;
  /**
   * The address is the one the agent itself named for a visit (the first hop of its own `goto`),
   * not a redirect target, nor anything a page navigated to: only such an address may be taken as
   * the agent's own choice.
   */
  named?: boolean;
};

/**
 * The answer: where to go (the address the policy normalised, which is the one that is requested)
 * and where that is (`scope`, which narrows what a redirect that follows may reach), or no. It
 * holds no reason: the page never learns why.
 */
export type GuardVerdict = { allowed: true; url: string; scope: AddressClass } | { allowed: false };

/** Decides every request the browser makes. The driver asks it before each one and obeys it. */
export type RequestGuard = (request: GuardRequest) => Promise<GuardVerdict>;

/** How the extension reaches the network for the browser: one pinned connection per request. */
export type NetworkAccess = {
  /**
   * A dispatcher pinned to the checked addresses of `url`, every one of which must be where the
   * host's name says and no further than `reach`; throws when there is none.
   */
  dispatcherFor: (params: {
    url: URL;
    signal: AbortSignal;
    reach: AddressClass;
    /**
     * Told of every socket the dispatcher opens, so a caller that upgrades a connection (a
     * WebSocket, whose socket the dispatcher no longer owns) can end it itself.
     */
    onSocket?: (socket: Socket) => void;
  }) => Promise<Dispatcher>;
};

/** The bounds on one browser: every wait and every size has one. */
export type DriverLimits = {
  /** Time for one navigation or action. */
  actionTimeoutMs: number;
  /** Time for one request on the network. */
  requestTimeoutMs: number;
  /** Bytes of one response the browser is given. */
  maxResponseBytes: number;
  /** Pages open at once. */
  maxPages: number;
};

/** What the driver needs to start one browser. */
export type LaunchParams = {
  executablePath: string;
  headless: boolean;
  /** A fresh, empty, private folder the browser keeps its profile in; the caller removes it. */
  profileDir: string;
  guard: RequestGuard;
  limits: DriverLimits;
  /** Use the browser's own sandbox. Only a host that cannot (a container) turns it off. */
  sandbox: boolean;
  /** Told of a failure inside the browser that no call is waiting on. */
  onProblem: (caughtError: unknown) => void;
};

/** Why a page action failed: the only things a tool says about it. */
export type PageFailure =
  | 'navigation-failed'
  | 'blocked'
  | 'timed-out'
  | 'cancelled'
  | 'too-many-pages'
  | 'page-closed'
  | 'element-not-found'
  | 'too-large';

/** Where the page is. */
export type PageLocation = { url: string; title: string };

/** One page of the browser. */
export type DriverPage = {
  /**
   * Visits `url`, which must be an address a `RequestGuard` allowed. Follows the redirects of the
   * main frame one hop at a time, each through the guard. Throws a `PageActionError`.
   */
  goto: (params: { url: string; signal: AbortSignal }) => Promise<PageLocation>;
  /** The visible text of the page, at most `maxBytes` bytes of it. */
  text: (params: { maxBytes: number; signal: AbortSignal }) => Promise<string>;
  /**
   * The page as an accessibility tree in text, each element that can be acted on carrying a
   * reference (`[ref=e12]`) that `click` and `type` accept; at most `maxBytes` bytes of it.
   */
  snapshot: (params: { maxBytes: number; signal: AbortSignal }) => Promise<string>;
  /**
   * A JPEG of what the window shows (never more than the window), at most `maxBytes` bytes;
   * `too-large` when it cannot be made that small.
   */
  screenshot: (params: { maxBytes: number; signal: AbortSignal }) => Promise<Uint8Array>;
  /**
   * Sets the size of the page area, in pixels, for this page and every page that takes its place
   * (a visit to a more private address makes a new one). The caller keeps the size within
   * `VIEWPORT_LIMITS`.
   */
  resize: (params: { width: number; height: number; signal: AbortSignal }) => Promise<void>;
  /** Clicks the element a snapshot named by `ref`; `element-not-found` when there is none. */
  click: (params: { ref: string; signal: AbortSignal }) => Promise<PageLocation>;
  /** Types `text` into the element named by `ref`, and presses Enter when `submit`. */
  type: (params: {
    ref: string;
    text: string;
    submit: boolean;
    signal: AbortSignal;
  }) => Promise<PageLocation>;
  /** Where the page is now. */
  location: () => Promise<PageLocation>;
  close: () => Promise<void>;
};

/** One running browser. */
export type DriverBrowser = {
  /** Opens a page; throws a `PageActionError` (`too-many-pages`) beyond the limit. */
  openPage: () => Promise<DriverPage>;
  /** How many pages the browser has open now, popups that are being closed included. */
  pageCount: () => number;
  /** The process id of the browser program, when it is known. */
  processId: number | undefined;
  /** Settles when the browser has ended, however it ended. */
  closed: Promise<void>;
  /** Closes it, and kills it and what it started if it does not end within `graceMs`. */
  close: (params: { graceMs: number }) => Promise<void>;
};

/** The one thing between this extension and a browser library. A test uses a fake. */
export type BrowserDriver = {
  /** Starts a browser. Throws a `BrowserUnavailableError` when there is none to start. */
  launch: (params: LaunchParams) => Promise<DriverBrowser>;
};
