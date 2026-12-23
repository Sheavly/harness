import type { WebFetchPolicy } from '@sheavly/tools/web-fetch/web-fetch.types';
import type { PageFailure } from './browser-driver.types.js';

/** How long the browser program may take to start before the launch is given up. */
export const LAUNCH_TIMEOUT_MS = 20_000;

/** How long a browser may take to close before it is killed. */
export const CLOSE_GRACE_MS = 5_000;

/** How many redirects of one request are followed. */
export const MAX_REDIRECT_HOPS = 5;

/** The size of the window the pages are drawn in. */
const VIEWPORT = { width: 1280, height: 800 } as const;

/**
 * What the browser context is made with, besides where it lives: no download is accepted, no
 * service worker may register (one is a second place a page runs, and fetches, on its own), and
 * no permission is granted. A test launches a browser with the same options, so a change to them
 * is one a test sees.
 */
export const CONTEXT_OPTIONS: {
  acceptDownloads: boolean;
  serviceWorkers: 'block' | 'allow';
  permissions: string[];
  viewport: { width: number; height: number };
  locale: string;
} = {
  acceptDownloads: false,
  serviceWorkers: 'block',
  permissions: [],
  viewport: VIEWPORT,
  locale: 'en-US',
};

/**
 * What is written into the fresh profile before the browser starts. WebRTC may use no UDP and no
 * route a proxy does not carry (a page cannot send UDP to a STUN or TURN server of its choosing,
 * which would go around every request this extension serves), and no download is allowed
 * (`download_restrictions` 3 blocks all of them).
 */
export const PROFILE_PREFERENCES = {
  webrtc: {
    ip_handling_policy: 'disable_non_proxied_udp',
    multiple_routes_enabled: false,
    nonproxied_udp_enabled: false,
  },
  download_restrictions: 3,
} as const;

/**
 * Run before any script of a page, in every frame: the page has no `RTCPeerConnection` at all.
 * Only a third line of defence behind the browser's options and the profile, since a frame the
 * script does not reach (none is known, but a worker would be one) would still have the object.
 */
export const NO_WEBRTC_SCRIPT = `(() => {
  for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection']) {
    try {
      Object.defineProperty(window, name, { value: undefined, writable: false, configurable: false });
    } catch (error) {
      // A property that cannot be redefined is left; the browser's options still stop its traffic.
    }
  }
})();`;

/** The only sentence a tool says about a failed page action, by why it failed. */
export const PAGE_FAILURE_MESSAGES: Record<PageFailure, string> = {
  'navigation-failed': 'The page could not be loaded.',
  blocked: 'The page, or a redirect of it, is not allowed to be visited.',
  'timed-out': 'The page did not answer in time.',
  cancelled: 'The action was cancelled.',
  'too-many-pages': 'The browser already has as many pages open as it may.',
  'page-closed': 'The page was closed.',
  'element-not-found':
    'That element could not be used: no element has that reference, or it is hidden, covered or disabled. Take a new snapshot and choose another.',
  'too-large': 'The result was larger than the limit.',
};

/** The JPEG qualities a screenshot is tried at, best first, until it fits the byte limit. */
export const SCREENSHOT_QUALITIES: readonly number[] = [70, 45, 25];

/** What a reference from a snapshot looks like: the only thing put in a selector. */
export const ELEMENT_REF_PATTERN = /^[A-Za-z0-9]{1,24}$/u;

/** The pinned fetch is held to the same rules as `web_fetch`; only the size and time are ours. */
export const NETWORK_POLICY: Omit<WebFetchPolicy, 'maxBytes' | 'timeoutMs'> = {
  maxChars: 0,
  maxRedirects: 0,
  deniedDomains: [],
};

/** The status codes that send the request somewhere else. */
export const REDIRECT_STATUSES: readonly number[] = [301, 302, 303, 307, 308];

/**
 * How long after a click or a typed Enter the page is given to start the navigation it caused (a
 * link, a form) before it is called settled: the navigation starts a moment after the action
 * returns, and the call then waits for it to end.
 */
export const NAVIGATION_GRACE_MS = 100;

/** How long the empty page that answers a redirect is waited for before the redirect is followed. */
export const REDIRECT_COMMIT_MS = 5000;

/** The longest `Set-Cookie` header of a redirect that is kept; a browser refuses a larger cookie. */
export const MAX_SET_COOKIE_LENGTH = 4096;

/** The code of the escape character, which starts a terminal control sequence. */
export const ESC = 0x1b;

/** The code of the bell, which ends a string sequence. */
export const BEL = 0x07;

/** The single-character forms of the control sequence introducer and the operating system command. */
export const C1_CSI = 0x9b;
export const C1_OSC = 0x9d;

/** The start of the name of every profile folder, which is how a stale one is told from others. */
export const PROFILE_FOLDER_PREFIX = 'sheavly-browser-';

/** The most bytes of an owner file that are read: a process number is ten digits at most. */
export const MAX_OWNER_FILE_BYTES = 32;

/** The longest a launch waits for the sweep of stale profile folders. */
export const SWEEP_TIMEOUT_MS = 3000;

/** The file in a profile folder that names the process that made it. */
export const PROFILE_OWNER_FILE = 'sheavly-owner.pid';

/** The longest a cookie lives, as in a browser: 400 days, in seconds. */
export const MAX_COOKIE_LIFETIME_SECONDS = 400 * 24 * 60 * 60;

/** The most cookies kept from the response of one redirect hop. */
export const MAX_COOKIES_PER_HOP = 20;

/** Headers that belong to one connection or are rebuilt by the browser, never forwarded. */
export const DROPPED_REQUEST_HEADERS: readonly string[] = [
  'host',
  'connection',
  'content-length',
  'transfer-encoding',
  'keep-alive',
  'upgrade',
  'accept-encoding',
];

/**
 * The request headers that go on to another origin after a redirect: what a browser sets for every
 * request itself. Nothing else does, whatever name it has.
 */
export const CROSS_ORIGIN_KEPT_HEADERS: readonly string[] = [
  'accept',
  'accept-language',
  'content-language',
  'content-type',
  'user-agent',
  'upgrade-insecure-requests',
];

/** The families of headers a browser sets itself (client hints and fetch metadata). */
export const CROSS_ORIGIN_KEPT_PREFIXES: readonly string[] = ['sec-ch-', 'sec-fetch-'];

/** Response headers the browser must not be given: the body was decoded, and cookies go apart. */
export const DROPPED_RESPONSE_HEADERS: readonly string[] = [
  'content-encoding',
  'content-length',
  'transfer-encoding',
  'connection',
  'keep-alive',
  'set-cookie',
];

/**
 * What the browser is started with, besides its profile. Everything it fetches goes through the
 * extension, so it is also given no way to reach the network itself: no name resolves, and the
 * proxy it would use for the rest (a connection a page can make without a request, such as a
 * preconnect) is a closed local port, loopback included.
 */
export const CHROME_ARGS: readonly string[] = [
  '--proxy-server=http://127.0.0.1:1',
  '--proxy-bypass-list=<-loopback>',
  '--host-resolver-rules=MAP * ~NOTFOUND',
  '--deny-permission-prompts',
  // Not `--force-webrtc-ip-handling-policy`, which has no effect in Chrome 153: a page still sent
  // UDP to a STUN server of its choosing. The profile holds the same policy as a second mechanism.
  '--webrtc-ip-handling-policy=disable_non_proxied_udp',
  // A page that allocates without end dies at this heap size (its tab crashes, the browser and the
  // next page go on) instead of taking the machine's memory. Only the script heap is limited: a
  // page can still hold much in images, layers and WebAssembly, which no switch bounds.
  '--js-flags=--max-old-space-size=512',
  '--disable-background-networking',
  '--disable-component-update',
  '--disable-sync',
  '--disable-extensions',
  '--disable-features=Translate,MediaRouter,OptimizationHints',
  '--no-first-run',
  '--no-default-browser-check',
  '--no-pings',
  '--mute-audio',
  '--password-store=basic',
];

/** Where a browser is looked for when the settings name none, in order. */
export const WELL_KNOWN_BROWSERS: readonly string[] = [
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/local/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/snap/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
];
