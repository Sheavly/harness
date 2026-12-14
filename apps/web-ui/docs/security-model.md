# Security model

The gateway is the only thing between a browser, which attackers can reach, and a backend token
that must never leave the server. This page says what each module that exists defends. It grows
with the modules.

## Headers on every response

`securityHeaders()` (`src/security-headers/security-headers.utils.ts`) returns the headers every
gateway response carries, a refusal and an error included:

- A Content-Security-Policy that allows only the page's own origin: no inline script, no
  `eval`, no framing, no `base` element, and `require-trusted-types-for 'script'` so a string
  cannot reach an HTML sink. The directives are the ones of the UI framework spec, written out in
  `security-headers.constants.ts` and compared with the spec's string in the module's test.
- `X-Content-Type-Options: nosniff`, so the browser trusts the declared type.
- `Referrer-Policy: no-referrer`, so no page address leaves with a request.
- `Cross-Origin-Opener-Policy` and `Cross-Origin-Resource-Policy` of `same-origin`, so no other
  origin can hold a reference to the page or load its responses.
- `Cache-Control: no-store`, so nothing from a conversation lands in a cache.

No CORS header is ever set: nothing cross-origin may read a gateway response. Every call returns a
new object, so one response that adds a header cannot change the next.

## Checks before any route

`checkRequest()` (`src/request-checks/request-checks.utils.ts`) judges a request from what the
socket delivered, before a route, a session or a body is looked at. node:http accepts several
shapes a gateway must not trust (an absolute-form target, two `Host` headers, `..` and escaped
slashes in the path), so the checks read the raw target and the raw header list:

- The target is a plain origin-form path: no `//`, no `.` or `..` or empty segment, no backslash,
  fragment mark or control character, no escaped dot, slash, backslash, DEL or control character,
  and at most 2048 characters (2048 is let through, 2049 is refused). Nothing is decoded. The rule
  reads the whole target, query string included: an upload whose `name` holds an encoded `/` or `\`
  (`%2f`, `%5c`) or an encoded control character (`%00` to `%1f`, `%7f`) is refused with the fixed
  403 before any route is looked at.
- There is exactly one `Host` header and it is `127.0.0.1:<port>`: a foreign name (DNS rebinding),
  `localhost`, another port or a repeated header is refused.
- The method belongs to the class of the path. The page takes GET and HEAD; the code exchange is a
  POST and the logout a DELETE of `/session`; the API takes GET for reads and POST, PUT, DELETE and
  QUERY for writes. A preflight (OPTIONS) or any other method is refused, so no CORS answer exists.
- Sec-Fetch-Site must be `same-origin` for the API and `/session`, and be there: a page on another
  local port is same-site, so the session cookie would reach the gateway, and this header is what
  refuses it. The page itself also accepts `none` (a typed address) and an absent header.
- Origin must be the gateway's own origin on every write and on `/session`, and may be absent only
  on an API read. `null`, a foreign origin or a repeated header is refused.

A request that passes is split once into path and query and told whether it needs a session; the
session check is the next stage. Every refusal is the same 403 (`sendForbidden()`,
`src/refusal/refusal.helper.ts`): one fixed JSON body that names no cause and reflects nothing of
the request, the security headers above, and `Connection: close` so a body or pipelined request
behind a refused one is never parsed.

The headers limit what a page may do once it loads; the checks decide who may reach a route.

## The launch code and the session

A browser gets a session in one way: the launcher opens the page with a one-time code in the URL
fragment, which no server ever receives and no `Referer` carries, and the page posts it to
`/session` from its own origin. `SessionStore` (`src/session/session.service.ts`) holds the state:

- The code is 256 random bits from `node:crypto`, valid for 120 seconds, and only its SHA-256 is
  kept. It works once: it is spent in the same synchronous step that checks it, so two exchanges
  that arrive together are two events on one thread and exactly one wins. A code that has expired
  is spent as well. A wrong code gets nothing and does not touch the real one, so a stranger
  guessing cannot burn the link. Issuing a new code replaces the old one.
- A session key is 256 random bits with no relation to the backend token, and only its hash is
  kept. A request's key is compared with every session in constant time (`timingSafeEqual` over
  hashes of equal length) without stopping at the first match. A session ends after two idle hours,
  twelve hours in all, on logout, when a ninth one starts and pushes out the oldest, or when the
  store is cleared.
- The cookie is `sheavly_ui` with `HttpOnly; SameSite=Strict; Path=/` and a `Max-Age`, no `Domain`
  and no `Secure` (loopback HTTP has no TLS, and a `__Host-` name needs `Secure`). SameSite
  ignores ports, so it is not the defence against another local server: the Sec-Fetch-Site and
  Origin checks are. `readSessionKey()` finds no session in a request with two Cookie headers or
  the cookie twice, so a cookie planted beside the real one cannot choose which is read.
- The exchange body is JSON of at most 256 bytes with exactly one key, `code`. A wrong content
  type, an oversized, malformed or extra-keyed body, and a guessed, spent or expired code all
  get the one fixed 403 of the request checks, so a caller learns nothing about why.

A cookie is port-agnostic and any local server the browser contacts at 127.0.0.1 receives it, so a
hostile local process can replay it from outside a browser. The session limits (idle, absolute,
logout, ending with the gateway) shorten that, and cannot remove it.

## The page

The built page is served from a fixed list, not from a folder. `loadStaticManifest()`
(`src/static-files/static-files.helper.ts`) reads the build folder once, when the gateway starts,
and keeps each file in memory under its exact request path. A request then does a map lookup with
the raw path; no file system call and no path join follows from anything a browser sends, so path
traversal has nothing to act on, and a file that changes or is replaced on disk afterwards changes
nothing that is served.

- Only regular files of a known type (`html`, `js`, `css`, `map`, `json`, `svg`, `png`, `ico`,
  `woff2`, `txt`) whose names are plain (letters, digits, dot, dash, underscore, no leading dot) are
  listed. A symbolic link, a dot file, a folder, an odd name or an unknown type is skipped. A folder
  is not a key, so `/assets` is a 404. `/assets/` and `/index.html/` are not: the request checks
  refuse a target with an empty last segment, so those two get the fixed 403 and never reach the
  lookup.
- Starting fails with `ClientNotBuiltError`, naming no path, when the folder is missing, has no
  `index.html`, holds more than 512 files, holds a file over 8 MiB or goes more than 8 folders deep
  (a build that deep is a mistake, so it is not served in part).
- `/` is the page. A request for anything not in the list gets the one fixed 404 body, the same for
  an unknown file, a folder without a trailing slash and a link out of the page.
- Everything that is listed is served from the page origin under the page's policy, a `.map`
  or `.svg` file included: a source map is readable by anyone who can reach the gateway with a
  session cookie or a navigation, and an SVG runs under `script-src 'self'` like the page. A build
  must not put a map it does not want public, or an SVG it does not trust, in the folder.
- Every page response carries the security headers (`Cache-Control: no-store` among them) and the
  type of the file, which the browser must not sniff. A page request is a GET or HEAD whose
  Sec-Fetch-Site is absent, `same-origin` or `none`, and it needs no session, since the page
  holds nothing private.
