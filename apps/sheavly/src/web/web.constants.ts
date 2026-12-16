export const WEB_NAME = 'web';

export const WEB_SUMMARY = 'Open the web UI of your running server in the browser';

/** Prints the link instead of opening it. */
export const NO_OPEN_FLAG = '--no-open';

/** Serves the page from a dev server on this machine instead of the built page. */
export const DEV_SERVER_FLAG = '--dev-server';

/** The programs that open a link in the user's browser, by platform; the link is their one argument. */
export const OPENER_PROGRAMS = {
  linux: { program: 'xdg-open', leading: [] },
  darwin: { program: 'open', leading: [] },
  win32: { program: 'rundll32', leading: ['url.dll,FileProtocolHandler'] },
} as const;

/** The `--help` pointer every usage error of the command ends with. */
export const WEB_USAGE_HINT = 'Run "sheavly web --help".';

/**
 * The only link the opener accepts: the gateway's own origin and a one-time code. A link that
 * begins with anything else (a dash that would be an option, another scheme, another host) is
 * refused before any program starts.
 */
export const LAUNCH_URL_PATTERN = /^http:\/\/127\.0\.0\.1:[0-9]{1,5}\/#code=[A-Za-z0-9_-]{43}$/;

/** How long an opener may run before it counts as started: a browser that stays in front. */
export const OPENER_GRACE_MS = 3000;

/** The variables that hold a token and so never reach the opener, which has no use for them. */
export const OPENER_WITHHELD_ENV: readonly string[] = ['SERVER_TOKEN', 'BACKEND_TOKEN'];

export const BACKEND_URL_NOTE =
  'BACKEND_URL is ignored by "sheavly web": the token goes only to a server found and verified through its discovery file.';

export const STOP_HINT = 'Press Ctrl+C to stop.';

export const NO_OPEN_HINT =
  'Open this link in your browser. It works once and expires after two minutes:';

export const OPEN_FAILED_MESSAGE =
  'The browser could not be opened. Run "sheavly web --no-open" and open the link it prints.';

export const INVALID_LINK_MESSAGE =
  "The browser was not opened: the link is not the gateway's own.";

export const UNEXPECTED_ERROR_NOTE = 'sheavly web: a request failed unexpectedly';

/** How long the dev server has to answer the probe, in milliseconds. */
export const PROBE_TIMEOUT_MS = 3000;

/** What a dev server that does not answer is told, with nothing of what was asked or answered. */
export const DEV_SERVER_UNREACHABLE_MESSAGE =
  'The dev server did not answer. Start it with `npm run dev -w @sheavly/web-ui` and run the command again.';

export const WEB_HELP = `Usage: sheavly web [--no-open] [--dev-server <url>]

Opens the web UI of your running server in your browser. The server is found through its
discovery file and proven by its handshake first, as \`sheavly chat\` does; with none running it
says so and exits 1. BACKEND_URL is ignored.

A small gateway listens on 127.0.0.1, on a port the system picks, and serves the page. The browser
never gets the server's token: the gateway holds it and adds it to the requests it forwards. The
browser is opened with a link that carries a one-time code, which works once and expires after
two minutes; the page trades it for a session cookie. The page needs a build first:
\`npm run build -w @sheavly/web-ui\`.

  --no-open            do not start a browser: print the link, with its code, for you to open
  --dev-server <url>   serve the page from a dev server on this machine (an http URL with a
                       port on 127.0.0.1, localhost or [::1]), as \`npm run dev -w @sheavly/web-ui\`
                       starts one; it is checked before anything else and must answer

It prints the address of the gateway, never the code unless you asked with --no-open, and never
the token. Ctrl+C, SIGTERM or SIGHUP stops the gateway and ends the command at once with exit
code 0, also while it is still starting (it then prints nothing and does not open the browser); a
second Ctrl+C ends it at once even if that hangs.

THE LINK CARRIES THE CODE. Opening it puts the code on the browser's command line, where another
user of this machine can read it for the moments before the page uses it; if they use it first,
your page says the link was already used and you run the command again. The same user could read
the token from the discovery file anyway.
`;
