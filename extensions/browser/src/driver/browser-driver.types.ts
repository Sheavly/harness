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
  | 'too-large'
  | 'no-earlier-page'
  | 'no-later-page'
  | 'would-resend-form'
  | 'point-outside'
  | 'touch-off';

/** Where the page is. */
export type PageLocation = { url: string; title: string };

/** A point of the page area, in pixels from its top left corner. */
export type PagePoint = { x: number; y: number };

/** What an action is aimed at: an element a snapshot named, or a point of the page area. */
export type PageTarget = { kind: 'element'; ref: string } | ({ kind: 'point' } & PagePoint);

/** Where a scroll goes: a way and a number of pixels, or to an element a snapshot named. */
export type ScrollTarget =
  | { kind: 'direction'; direction: 'up' | 'down' | 'left' | 'right'; pixels: number }
  | { kind: 'element'; ref: string };

/** Where a drag ends: on a target, or this many pixels from where it began. */
export type DragTarget = PageTarget | { kind: 'offset'; dx: number; dy: number };

/** How a click is made. Only Shift can be held: the other modifiers open tabs and save links. */
export type ClickOptions = {
  button: 'left' | 'right' | 'middle';
  clicks: 1 | 2 | 3;
  holdMs: number;
  shift: boolean;
};

/** One key or one text, typed key by key. The caller has put a key to the allow-list. */
export type KeyStroke =
  { action: 'down' | 'up'; key: string } | { action: 'type'; text: string; delayMs: number };

/** What the page area is made like: its size, and whether it is a touch screen, a phone, how sharp. */
export type DeviceSpec = {
  width: number;
  height: number;
  touch: boolean;
  mobile: boolean;
  deviceScaleFactor: number;
};

/** A gesture of fingers. Every one needs touch to be on (`touch-off` otherwise). */
export type TouchGesture =
  | { kind: 'tap'; at: PageTarget; taps: 1 | 2; holdMs: number }
  | { kind: 'swipe'; at: PageTarget; dx: number; dy: number; speed: number; fling: boolean }
  | { kind: 'pinch'; at: PageTarget; scale: number; speed: number }
  | { kind: 'two-finger'; at: PageTarget; dx: number; dy: number; durationMs: number }
  | { kind: 'rotate'; at: PageTarget; degrees: number; radius: number; durationMs: number };

/** What a page told of itself since the last read: one entry of the console. */
export type ConsoleEntry =
  | { kind: 'console'; level: string; text: string }
  | { kind: 'error'; text: string }
  | {
      kind: 'request';
      method: string;
      /** The address without its query and fragment: both can hold what the page keeps secret. */
      url: string;
      /** The status of the answer; none when the request failed before one. */
      status: number | null;
      failure: 'blocked' | 'failed' | null;
    };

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
   * Sets what the page area is made like, for this page and every page that takes its place (a
   * visit to a more private address makes a new one). The caller keeps it within the limits.
   */
  resize: (params: { device: DeviceSpec; signal: AbortSignal }) => Promise<void>;
  /** Clicks the target; `element-not-found` when there is no such element, `point-outside` for a point off the page. */
  click: (params: {
    target: PageTarget;
    options: ClickOptions;
    signal: AbortSignal;
  }) => Promise<PageLocation>;
  /** Types `text` into the element named by `ref`, and presses Enter when `submit`. */
  type: (params: {
    ref: string;
    text: string;
    submit: boolean;
    signal: AbortSignal;
  }) => Promise<PageLocation>;
  /** Moves the pointer over the target. */
  hover: (params: { target: PageTarget; signal: AbortSignal }) => Promise<PageLocation>;
  /** Scrolls the page, or brings an element into view. */
  scroll: (params: { target: ScrollTarget; signal: AbortSignal }) => Promise<PageLocation>;
  /** Drags from a target to another, or by an offset (a slider, a canvas). */
  drag: (params: {
    from: PageTarget;
    to: DragTarget;
    signal: AbortSignal;
  }) => Promise<PageLocation>;
  /** Turns the mouse wheel by `dx` and `dy` pixels over `at` (the middle of the page when none). */
  wheel: (params: {
    at: PagePoint | null;
    dx: number;
    dy: number;
    signal: AbortSignal;
  }) => Promise<PageLocation>;
  /** Presses the mouse at the first point, moves it through the others and lets go at the last. */
  path: (params: { points: readonly PagePoint[]; signal: AbortSignal }) => Promise<PageLocation>;
  /**
   * Presses a key or a chord. The caller has put it to the allow-list: the driver sends it to the
   * page as it is given.
   */
  press: (params: { key: string; signal: AbortSignal }) => Promise<PageLocation>;
  /** Holds a key down, lets it up, or types a text key by key. */
  key: (params: { stroke: KeyStroke; signal: AbortSignal }) => Promise<PageLocation>;
  /** A gesture of fingers; `touch-off` when touch is not on. */
  touch: (params: { gesture: TouchGesture; signal: AbortSignal }) => Promise<PageLocation>;
  /** Picks an option of a native `<select>` by its value or its label. */
  select: (params: {
    ref: string;
    choice: { value: string } | { label: string };
    signal: AbortSignal;
  }) => Promise<PageLocation>;
  /**
   * Moves one step back or forward in the history of this page, or loads it again. The address it
   * goes to is held to the guard and to what this page may reach, as any move the page makes: one
   * that is more private than a document the page has run is refused, and the page stays where it
   * is. A page that replaced another has none of its history (`no-earlier-page`).
   */
  history: (params: {
    move: 'back' | 'forward' | 'reload';
    signal: AbortSignal;
  }) => Promise<PageLocation>;
  /** What the page logged, threw and failed to load since the last read, which empties it. */
  takeConsole: () => Promise<{ entries: ConsoleEntry[]; dropped: number }>;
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
