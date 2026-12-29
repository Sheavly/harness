import type { LookupAddress } from 'node:dns';
import type { PageFailure } from './browser-driver.types.js';

/** How long the browser program may take to start before the launch is given up. */
export const LAUNCH_TIMEOUT_MS = 20_000;

/** How long a browser may take to close before it is killed. */
export const CLOSE_GRACE_MS = 5_000;

/** How many redirects of one request are followed. */
export const MAX_REDIRECT_HOPS = 5;

/** The size of the window the pages are drawn in. */
const VIEWPORT = { width: 1280, height: 800 } as const;

/** The smallest and the largest page area, in pixels, that `browser_resize` sets. */
export const VIEWPORT_LIMITS = {
  minWidth: 320,
  maxWidth: 3840,
  minHeight: 320,
  maxHeight: 2160,
} as const;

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

/** The network failure codes a page's own request or socket ends with: the server is the trouble. */
export const PAGE_NETWORK_CODES: readonly string[] = [
  'ECONNREFUSED',
  'ECONNRESET',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ETIMEDOUT',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'EPIPE',
];

/** An address in a text: a scheme, then everything up to a space or a quote. */
export const ADDRESS_IN_TEXT = /\b[a-z][a-z0-9+.-]*:\/\/[^\s'"<>()]+/giu;

/** The most characters of a console text that are kept. */
export const MAX_CONSOLE_TEXT = 500;

/**
 * Run before any script of a page, in every frame it reaches: `window.print` does nothing. With a
 * window the browser would open its own print dialog, which a page could open as often as it likes
 * over what the user is doing. The browser's own shortcut for it is refused with the other
 * shortcuts; the headless browser has no dialog, so this is seen only in a window.
 */
export const NO_PRINT_SCRIPT = `(() => {
  try {
    Object.defineProperty(window, 'print', {
      configurable: true,
      writable: true,
      value: function print() {},
    });
  } catch (error) {
    // A property that cannot be redefined is left as it is.
  }
})();`;

/**
 * Run before any script of a page, in every frame it reaches: a string or an error handed to a
 * `console` method is cut to the most the console shows before the browser takes it, so a page
 * that logs a string of 150 megabytes costs no memory here (the browser would otherwise send it
 * whole, and the library would hold it). What it does not reach is measured and said in the
 * design notes.
 */
export const CONSOLE_BOUND_SCRIPT = `(() => {
  const limit = ${MAX_CONSOLE_TEXT};
  const cut = (value) => {
    let text = null;

    if (typeof value === 'string') {
      text = value;
    } else if (value instanceof Error) {
      text = String(value.name) + ': ' + String(value.message);
    }

    if (text === null) {
      return value;
    }

    return text.length > limit ? text.slice(0, limit) + '…' : text;
  };

  for (const name of Object.getOwnPropertyNames(console)) {
    const original = console[name];

    if (typeof original !== 'function') {
      continue;
    }

    try {
      Object.defineProperty(console, name, {
        configurable: true,
        writable: true,
        value: function (...args) {
          return original.apply(console, args.map(cut));
        },
      });
    } catch (error) {
      // A method that cannot be replaced is left: its text is cut again when it is heard.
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
  'no-earlier-page': 'There is no earlier page in the history of this page.',
  'no-later-page': 'There is no later page in the history of this page.',
  'would-resend-form':
    'That page is the answer to a form. Loading it again would send the form again, so it is refused.',
  'point-outside': 'That point is outside the page area.',
  'touch-off': 'Touch is off. Turn it on with browser_resize (touch: true).',
};

/** The longest value or label of an option a tool names. */
export const MAX_OPTION_TEXT = 500;

/** The most pixels one scroll moves, and what it moves when no number is given. */
export const MAX_SCROLL_PIXELS = 5000;
export const DEFAULT_SCROLL_PIXELS = 600;

/** The bounds of the pointer: a hold, the points of a path, a turn of the wheel, a key's delay. */
export const MAX_HOLD_MS = 5000;
export const MAX_PATH_POINTS = 50;
export const MAX_WHEEL_DELTA = 5000;
export const MAX_KEY_DELAY_MS = 200;
export const MIN_TOUCH_DURATION_MS = 50;

/** The bounds of the fingers: a swipe, its speed, a pinch, a turn, and how many steps a gesture is cut into. */
export const MAX_TOUCH_DISTANCE = 3840;
export const MIN_TOUCH_SPEED = 50;
export const MAX_TOUCH_SPEED = 10_000;
export const DEFAULT_SWIPE_SPEED = 1200;
export const FLING_SPEED = 8000;
export const MIN_PINCH_SCALE = 0.1;
export const MAX_PINCH_SCALE = 10;
export const MAX_ROTATE_DEGREES = 360;
export const MAX_TOUCH_RADIUS = 1000;
export const TOUCH_STEP_MS = 16;
export const MAX_TOUCH_STEPS = 120;
export const MAX_GESTURE_MS = 5000;
export const DOUBLE_TAP_GAP_MS = 60;
export const FLING_STOP_MS = 150;
export const MAX_TOUCH_POINTS = 5;

/** How far apart two fingers that move together are put, in pixels. */
export const FINGER_GAP = 30;

/** How far each finger of a pinch is from the middle before it starts, in pixels. */
export const PINCH_START_HALF = 50;

/** How long a call that has been cancelled or has run out of time waits for what it started to end. */
export const ACTION_SETTLE_GRACE_MS = 1000;

/** The bounds of a device the page area can be made like. */
export const DEVICE_SCALE_LIMITS = { min: 1, max: 4 } as const;

/** How long a scroll is given to settle (a page may scroll smoothly) before the page is read. */
export const SCROLL_SETTLE_MS = 150;

/** The steps a drag moves in. */
export const DRAG_STEPS = 8;

/** The console of a page: the most entries kept (the oldest are dropped), and the cut of each part. */
export const MAX_CONSOLE_ENTRIES = 200;
export const MAX_CONSOLE_URL = 300;

/** The JPEG qualities a screenshot is tried at, best first, until it fits the byte limit. */
export const SCREENSHOT_QUALITIES: readonly number[] = [70, 45, 25, 10];

/** What a reference from a snapshot looks like: the only thing put in a selector. */
export const ELEMENT_REF_PATTERN = /^[A-Za-z0-9]{1,24}$/u;

/** The addresses of a name on this machine (`localhost`, `*.localhost`): never looked up. */
export const LOOPBACK_ADDRESSES: readonly LookupAddress[] = [
  { address: '127.0.0.1', family: 4 },
  { address: '::1', family: 6 },
];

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
 * What the browser is started with, besides its profile and its way to the network (see
 * `chromeArgs`, which adds the proxy and the resolver rules to these). Everything it fetches goes
 * through the extension.
 */
export const CHROME_ARGS: readonly string[] = [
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
