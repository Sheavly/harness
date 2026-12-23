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
session check is the next stage. Every refusal is the same 403 (`sendFixed()`,
`src/refusal/refusal.helper.ts`): one fixed JSON body that names no cause and reflects nothing of
the request, the security headers above, and `Connection: close` so a body or pipelined request
behind a refused one is never parsed. The other answers the gateway makes up itself (404, 408, 413,
502 and 504) are fixed in the same way, each with its own one-line body.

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

The launcher (`sheavly web`) opens the browser with the launch link as an element of the opener
program's argument list (`apps/sheavly/src/web/open-browser.helper.ts`: an argument list and no
shell, the link built from the gateway's own origin and code), so for the moment before the page
trades it the code is in that process's arguments. On Linux another local user can read them in
`/proc/<pid>/cmdline` and race the exchange. That is a residual risk, detected and not prevented:
if the other user wins, the user's own page says the link was already used and the command is
run again, and a code works once and for 120 seconds only. The token is not in those arguments
(the launcher passes it to the gateway as an argument of a function, and never as an environment
variable, a command-line argument or a file), and the same user could read it from the discovery
file anyway. A launch file with mode 0600 that the page posts to the gateway would keep the code
out of every argument list, at the price of a file write and of one cross-site exception in the
checks; it is not built.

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

## Which routes pass

The gateway does not forward `/api/*` as a whole. `ROUTE_ACCESS`
(`src/route-access/route-access.constants.ts`) says, for every route of the backend's API, whether
it is forwarded or withheld, and it is typed over the protocol's `RouteName`: a route added to the
API is a type error here until someone decides. The conversation, stored conversation, attachment,
live frames, extension and health routes are forwarded. The setup, profile, model, credential, workspace
binding, trust and permission routes and the handshake are withheld, so a page that holds a session,
and any script that runs in it, cannot write a provider key, trust a folder or loosen what the
agent may run without asking.

`matchRoute()` (`src/route-access/route-access.utils.ts`) derives its matcher from the route table
and `ROUTE_ACCESS`: method, path shape, body kind, size limit, whether the answer is a stream or a
stored file, and the query keys a route declares all come from the protocol, none is written twice.
A path parameter is 1 to 128 of letters, digits and `._~:@-`, never a percent escape. The backend
path is rebuilt from the route and its checked parameters, and a query string is forwarded only for
a route that declares one, rebuilt from its declared keys. A withheld route, an unknown path, a
method the route lacks and a query it does not take all get the same fixed 404, so a caller cannot
tell which it was.

## Forwarding to the backend

`forwardRequest()` (`src/proxy/proxy.helper.ts`) is the only code that talks to the backend, and
`BackendTarget` (`src/proxy/backend-target.service.ts`) is the only code that holds its token. The
gateway takes the backend's URL and token as arguments and refuses a URL that is not `http` on
127.0.0.1, `localhost` or `[::1]` without credentials. The token is a private field read in one
method, and the target prints, serialises and inspects as `BackendTarget`, so a log line or an
error cannot carry it. No part of the gateway writes a log line.

`localhost` stays allowed on purpose: the backend publishes the host it was told to listen on
(`SERVER_HOST`), so a backend started with `SERVER_HOST=localhost` is found at
`http://localhost:<port>` and refusing the name would make that setup unusable. The residual risk
is that the name resolves on either IP family, so on a machine where another process listens on
the same port on the other family, the token could go to it. The default (`127.0.0.1`) has no such
gap, and a caller that wants none should hand the gateway the `127.0.0.1` form.

- **Request headers are built from nothing.** The backend gets its own Host, `Accept-Encoding:
identity`, one plain `Accept` if the browser sent one, the body's type and length, and the
  token as `Authorization` for a route that needs it. The browser's Authorization, Cookie, Origin,
  Referer, Sec-Fetch-*, forwarding and hop-by-hop headers never leave the gateway; the token is
  not sent to the one public route.
- **Bodies follow their route.** A route with no body takes none; a JSON route takes only JSON, up
  to the backend's own 5 MB; an upload takes a plain content type, up to the 32 MiB the route
  declares. The declared length is checked before anything is forwarded (413), and the bytes are
  counted as they stream, so a body that lies about its length is cut at the limit. A body that
  stops arriving for 10 seconds is cut with a 408. A repeated, signed or malformed length or
  content type is refused.
- **Answers are filtered.** The browser gets the gateway's security headers (its own policy and
  `nosniff` among them) and only the backend's `Content-Type`, `Content-Length` and
  `X-Accel-Buffering`. A `Set-Cookie`, `Location`, `WWW-Authenticate`, `Server`, CORS,
  Content-Security-Policy or Content-Disposition header of the backend is dropped: the gateway
  trusts the backend with what it is told, not with what the browser will do with it, so a backend
  policy never replaces the page's. A redirect (3xx), a 401 or a 407 is never passed on and never
  followed: the browser gets the fixed 502, since a 401 means the token is stale or the backend
  is not the one that was verified.
- **A stored file is always a sandboxed attachment.** On the download route the gateway sets
  `Content-Security-Policy: sandbox; default-src 'none'` and `Content-Disposition: attachment`
  itself, whatever type the backend declared (an HTML or SVG file with a script runs nowhere), and
  keeps `nosniff`. The backend's file name is kept only when it is plain (letters, digits, dot,
  dash, underscore, space, at most 100 characters); anything else is served as `download`.
- **The live frames are a stream of a stranger's bytes.** `QUERY /conversations/{id}/live` (images
  an extension pushes, `application/octet-stream` frames, never server-sent events) is forwarded
  like any private route: the same Host, Origin, Sec-Fetch-Site and session checks, the token added
  by the gateway, a JSON body and no query. It is a stream (`isStream`): its headers are flushed at
  once, it is tracked with the session that opened it and ends with it (a logout, the absolute
  limit, the gateway closing), and a page that leaves ends it at the backend. It has no class of
  limits of its own because none of the proxy's limits is a cap on the volume or the time of an
  answer after its headers (a test passes 48 MiB of frames through): the only clocks are the
  connect and first-answer ones, which stop when the backend's headers arrive. Its policy is the
  download's, `sandbox; default-src 'none'`, though it is no file (no `Content-Disposition`),
  `nosniff` and `no-store` stay, and the token scanner stays on: a frame that carries the token, or
  a start of it at the end of a write, cuts the stream and not a byte of it reaches the page.
  **A known limit, on purpose.** The scanner holds back at most the token's length minus one bytes
  of a write, and only when they equal the START of the token, until the next write, and no timer
  releases them (measured: 1, 4 and 48 bytes held, released by the next frame). A whole frame can
  never be held (a frame is over 100 bytes), but the NEWEST frame can stay invisible to the page
  until the next one arrives when it ends in bytes equal to the token's first bytes: in practice a
  WebP whose last byte equals the token's first byte (a PNG ends in `0x82`, a JPEG in `0xD9`). It is
  late, never lost or reordered, and `gateway-live-frames.test.ts` pins it. An idle-timer flush
  is NOT added: it would let a compromised backend split the token across chunks with a delay and
  slip it past the scanner, which is what the scanner is for. The wire has no heartbeat, so a quiet stream
  carries no byte, and neither the gateway nor the backend sets an idle bound for this route: a
  client that connects and dies without a trace, or just holds its socket, keeps one of the
  conversation's 16 follower slots until the transport notices (about the operating system's TCP
  timeout, an estimate, not measured), and 16 such connections make the real page get
  `too_many_subscriptions`: a holder of the session can lock the page out of live frames. The cap
  protects memory, not access; a dead client noticed within a bounded time is issue #825, and the
  gateway adds no keepalive or idle timer here. What
  the frames hold is never trusted: the page draws them as images from a hostile server and checks
  them again.
- **Nothing is buffered.** Event streams and uploads pipe through with backpressure. The headers
  of an event stream are flushed at once so the first event is not held back; those of every other
  answer go out with its first body byte, so a body that has to be refused can still get the fixed 502. A browser that leaves, or a backend that stops, ends the other side. Nothing limits a stream
  after its headers. A server-sent event stream has the backend's heartbeat every 15 seconds,
  which a dead connection fails to answer; the live frames stream has none (see above), and a dead
  peer of it is noticed by the transport alone.
- **Failures are fixed answers.** The backend cannot be reached or is not what was verified: 502.
  It does not answer within 130 seconds, or 5 seconds to connect: 504 and 502. The answers name no
  address, no error and no cause. A failure after the headers went out destroys the response. A
  backend that sends its headers and then stops before the first body byte of a non-stream answer
  gets the page the fixed 502, since the headers were not sent yet; an event stream, whose headers
  go out at once, is cut.

## The token in an answer

A backend that echoes what it was sent (its request headers in a JSON body, an error page, a debug
route) would put `Authorization: Bearer <token>` in front of the page. So every passed-through
answer, whatever its status, is scanned for the token.

- **The body.** `TokenScanner` (`src/proxy/token-scanner.service.ts`) is a pass-through transform
  over any passed-through body: JSON, error text, an event stream, an upload's answer, a stored
  file. It searches the exact token bytes across chunk boundaries and holds back only the bytes at
  the end of the stream so far that begin the token (usually none, never more than the token's
  length minus one), so a chunked answer is not delayed and a token cut into pieces is found. Memory
  is constant and backpressure and abort keep working. On a match nothing of it is written. If the
  headers are not sent yet, the browser gets the fixed 502; if they are (an event stream, or a body
  that already started), the connection is destroyed so the browser sees a failed response.
- **The headers.** Every value the backend wrote that the gateway would pass on or build from
  (`Content-Type`, `Content-Length`, `X-Accel-Buffering`, and `Content-Disposition` on a download)
  is checked for the token before anything is sent, and an answer with one is replaced by the fixed 502. The token is made of characters a file name may have, so this is what stops a backend that
  serves it as a name. The gateway's own security headers are not scanned: the backend did not write
  them, and a short token can be a substring of one (`ac` is inside `cache-control`) without any
  leak, which must not turn every answer into a 502.

The limit is the literal token. An echo that is encoded (base64, hex, URL escapes), split up or
reordered by the backend, or compressed, is not found; the proxy asks the backend for no
compression, but cannot make it comply. What the scan guarantees is that the headers the backend
sends cannot reach the page by being echoed verbatim, which is how a careless backend leaks.

## The gateway as a whole

`startGateway` (`src/gateway/start-gateway.helper.ts`) composes the parts above and adds what only
the whole has.

- **Where it listens.** On 127.0.0.1 and a port the system picks, never on another address, so no
  other host can reach it and no other program knows its port beforehand. `gateway.bound` is what
  `server.address()` says the socket is bound to, and the origin is built from it, so a test asserts
  the real address (`127.0.0.1`, IPv4, a port) and cannot pass on a bind the code only meant. A test
  also connects to the machine's other address and is refused; on a machine with no address but
  loopback that part has nothing to try.
- **What it is given.** The backend's URL and token, the folder of the built page and a callback,
  as arguments. It reads no environment variable, no discovery file and no other file than the
  page, and the token is never written anywhere: not a log line (the gateway prints nothing), not
  an error message, not `process.argv`, not a child's environment, not a response. It refuses a
  backend that is not on this machine before it listens. That the backend is the verified one is
  the caller's to prove before it hands over the token.
- **The order.** The request checks, then the session, then the route. A refusal before the
  route is one fixed 403 whatever failed, so what a hostile page learns from a refusal is nothing.
  The route-table test sends each defect (no session, a forged one, another site, a same-site
  page on another port, a navigation, a foreign Host, a DNS-rebound name, a doubled Host, a foreign
  or null Origin, no Origin on a write, an expired session) to every route of the API, forwarded or
  withheld, and asserts the backend was asked nothing.
- **What it refuses to be.** An upgrade request is dropped with no answer (but for the
  hot-update socket of dev mode, below), so no protocol the checks never saw can start on the
  socket, and so is a CONNECT (Node destroys the socket of a
  CONNECT nothing listens for; a test sends one and gets no byte). A request behind a refused one
  is not served, because the connection closes after every fixed answer. node:http answers a
  malformed request (two lengths, a length with a chunked framing, a folded header) with a bare 400
  before any gateway code runs, and the backend hears of none of them.
- **`Expect: 100-continue`.** The server listens for `checkContinue`, so Node does not send `100
Continue` by itself. The gateway sends it only once a request has passed the checks, has a live
  session, names a forwarded route and has a body its route accepts (or is a code exchange); a
  request that is refused gets its fixed answer and was never invited to send a body.
- **Time and size.** By default a connection has 10 seconds to send its headers, a request 125
  seconds to arrive (the backend's own limits), and an idle connection 5 seconds of keep-alive; a
  request may carry 2000 headers, and the server looks for connections past a limit every second.
  All five come from `startGateway`'s `limits` (`headersTimeoutMs`, `requestTimeoutMs`,
  `keepAliveTimeoutMs`, `maxHeadersCount`, `connectionsCheckIntervalMs`), so a test gives them
  small values and sees each act: a socket that sends a header byte every 100 ms or says nothing at
  all is closed, a body that drips is closed with a 408, an idle connection is closed, and a request
  past the header count is refused by Node with a 431 before any gateway code sees it. That 431,
  like a 408 from the timeouts and Node's bare 400, carries none of the gateway's security headers.
  A sweep every minute ends the sessions past their limits and the streams of ended sessions; an
  open stream counts as activity.
- **Time that is measured.** Session and code lifetimes are measured with `performance.now()`,
  which does not count the time a laptop spends asleep. A suspended machine therefore stretches
  them: the 120-second window of a code and the twelve hours of a session each run on awake time. A
  wall clock would fix that, but the repository's lint rule forbids reading one outside the shared
  clock helper, which this workspace does not depend on; `now` is injectable, so a launcher that
  wants wall time can pass it. The limits shorten the exposure of a stolen cookie, they do not
  bound it by the calendar.
- **When something unexpected happens.** What a request's handling throws that no check expected
  ends that request with a fixed 500 and goes to the callback the caller gave; the gateway keeps
  serving. A callback that throws changes nothing: every report goes through one wrapper that
  swallows the callback's failure, so the 500 is still sent and no rejection or exception reaches
  the process. A browser that leaves in the middle of its body is not such a failure: the exchange
  ends with no result, which a test observes on the promise of the exchange itself.
- **Closing.** `close` stops listening, destroys every connection and every stream, and forgets
  every session and the code. It is safe to call again.

## The bundle

The page's policy allows scripts and styles only from the gateway's own origin, so the build
(`vite.config.mjs`) must produce files and nothing else. `index.html` holds one external module
script and no inline script, style or event handler; Vite writes hashed files into `dist/client`
and adds no code to the page; no asset is inlined as a `data:` URL; the preload polyfill (extra
script in the entry) is off; and no source map is written, since the gateway would serve it to
anyone who can load the page. `bundle-build.test.ts` builds the page with the real configuration
and asserts each of these, and that the static server lists every file the build wrote, so a file
it would silently skip (a new extension, a name outside the plain set) fails the test, not the
launch.

`react` and `react-dom` are run-time dependencies because the bundle contains them, so they pass
the repository's licence check; Vite and its React plugin only build the page and are development
dependencies. Whether the bundle loads in a browser under this policy, Trusted Types included, is
a property of the browser, not of the files: the build test proves the files have no inline code,
not that the page runs.

## What the page does with the code and the session

`src/shell` is the only code that runs in the browser, and it holds nothing secret: the backend
token is never sent to it, and the one credential it has is a cookie it cannot read.

- **The code leaves the address first, in the first module the page loads.**
  `launch-capture.helper.ts` is the entry point's first import: as it is evaluated it reads the
  fragment into a module-level holder and rewrites the address with `history.replaceState`, before
  any other module has run. A module that throws while it loads, a dependency that fails, cannot
  leave the code in the URL and the history, which an exchange that ran after every import had
  evaluated could not promise. Any fragment is removed, a code or not. The holder is read once
  (`takeLaunchCode()` empties it), is not logged or stored, and a reload, which has no fragment,
  holds nothing. The fragment is never sent to a server and `Referrer-Policy: no-referrer` keeps
  the address out of requests, so the code is where it matters only for as long as the page needs
  it. A test pins the order of the entry's first two imports.
- **Only a fragment carries the code.** A `?code=` in the query string is not a launch code: the
  page ignores it and leaves it in the URL (a query is sent to the server and kept in logs, which
  is why the code travels in the fragment). The launch address the gateway issues is the only
  address that works.
- **The first navigation stays in the page's timing entries.** `performance.getEntries()` keeps the
  address the page was first loaded with, one-time code included, for the life of the page;
  `replaceState` does not rewrite it. Only the page's own scripts can read it, and a code works
  once, so what it holds is spent after the exchange.
- **The exchange is a plain same-origin request.** It posts `{ "code": … }` as JSON to `/session`
  with the browser's own `Origin` and `Sec-Fetch-Site`, `credentials: 'same-origin'` and
  `redirect: 'error'`; the page adds no other header. A 403 reads as a used or expired link, a failed
  request as an unreachable server, and neither is retried.
- **Everything after goes through the client's gateway mode.** `createClient({ gateway: true })`
  sends no `Authorization` header on any route and follows the path prefix `/api`; the only call is
  `getHealth`, the one public route. A 403 from the gateway reads as "no session" and anything
  else as an unreachable server.
- **A version is short.** The page draws a version of at most 64 characters (`MAX_VERSION_LENGTH`);
  a longer one is not the server's, and the page shows the unreachable message instead.
- **Text, never markup.** The two versions and the messages are drawn as React text nodes. No
  component uses `dangerouslySetInnerHTML`, `innerHTML`, `eval`, a string timer, `localStorage` or
  `sessionStorage`, and the component tests would fail if the version were drawn as markup or
  anything were written to storage. A lint rule that forbids these names is not part of this
  workspace yet, so today only review and those tests hold the line.
- **No code made from a string.** The policy has no `unsafe-eval`, and the schema library the
  client uses tries `new Function` on every load to see whether it may compile its parsers. The
  attempt fails and is caught, but the browser reports it as a violation and prints an error. The
  entry point therefore configures zod to run without generated code (`zod-jitless.helper.ts`,
  its first import) before any schema is built, and a test watches the `Function` constructor
  around the client's load to hold that.
- **One start.** The page starts the exchange once, before its first render, and does not use
  React's strict mode, which runs an effect twice and would try to trade a spent code.

## Dev mode

`startGateway({ devServer })` takes a Vite dev server on this machine instead of the built page.
Naming one is the only way in: nothing a request says can start it, and without it none of this
exists (no proxy, every upgrade dropped, only the production policy). The dev server itself is
Vite's own listener on 127.0.0.1, which any local process can already reach; the gateway adds
nothing to that exposure and takes nothing from the checks.

- **The dev server is loopback and nothing else.** `parseDevServerUrl()`
  (`src/dev-server/dev-server-target.utils.ts`) takes an `http` URL with a port on 127.0.0.1,
  `localhost` or `[::1]`, with no credentials, path, query or fragment, and throws `DevServerError`
  before anything listens for any other.
- **Every request still runs the checks.** A page or module request is the same `page` class as
  in production (GET or HEAD, the Host, a target with no dot segment, escape or backslash, a
  fetch that is not cross-site), so a foreign Host, a rebound name, a `..` path or a write never
  reaches Vite.
- **Only an allow-list reaches Vite.** Vite serves far more than the page needs: any file under its
  root (`/package.json`, `/vite.config.mjs`), a raw view of any source (`?raw`), any file on the
  disk through `/@fs/`, and a launcher that opens the editor (`/__open-in-editor`). Passing what
  merely looks like a path would give all of it to any local process, so `DEV_ALLOW_LIST`
  (`src/dev-server/dev-allow-list.constants.ts`) names what is forwarded and everything else is the
  fixed 404 with Vite never asked. The entries are what the page's module graph requests,
  measured in a real browser: the page (`/`, `/index.html`), `/@vite/client`, `/@react-refresh`,
  Vite's own `env.mjs` (the one `/@fs/` URL: the gateway works out `/@fs/<folder of the installed
vite package>/dist/client/env.mjs` when it starts, in `resolveViteEnvPath()`, and compares the
  path whole, so the same file name in any other directory, a dot-segment spelling or another
  file of Vite's client folder matches nothing), one file in `src/shell` or `src/errors` (with at most
  `?t=<digits>`, what Vite's client adds to fetch an update), and one `.js` file of the dependency
  cache `/node_modules/.vite/deps/` with `?v=<8 hex digits>`. A match is of the whole path and
  query, as sent, with no decoding: a case, a dot, an escape, a `%`, a dot file, a deeper folder, a
  query for the raw bytes, a URL, a worker or an import, or any other entry of `node_modules`
  matches nothing. A test table holds the reviewers' list of attacks (`/@fs/etc/passwd`, the
  editor launchers, `/@id/`, the config, `package.json`, `?raw`, dot files, `/%40fs/`, upper case,
  a trailing dot) against a fake Vite that records what it receives, and each entry of the list
  has a request that reaches it. A new folder the page's graph reaches is a new entry, reviewed.
- **None of the list needs a session, and that is measured, not chosen.** The page's own code
  trades the launch code for a session, so every file it is made of is fetched before a session
  can exist; the whole list is therefore pre-session. What is behind a session is the hot-update
  socket, the one thing the page's code does not fetch. That makes the page's own source (the two
  folders above and its dependency bundle) readable to any local process that asks, like the built
  page's bundle in production, and nothing else.
- **Vite is locked down as a second layer.** `vite.config.mjs` sets `server.fs.strict` with
  `allow` limited to the app's folder (not the repository root, which is Vite's default), denies
  dot files, keys and certificates, and bundles the workspace packages the page imports into the
  dependency cache so that no `/@fs/` path of a package is needed. A run against the real Vite
  showed what this does and does not do: `/@fs/` of a file outside the app answers 403, and the
  app's own `package.json` and `vite.config.mjs` still answer 200 when Vite is asked directly. The
  gateway's allow-list is the guard; these settings only narrow what a path that gets past it
  could reach. Editing a workspace package in dev needs a restart of the dev server.
- **Vite gets what it reads and nothing else.** `forwardDevPage()` writes its own Host, no
  compression and the few headers Vite answers from (`accept`, the cache validators and what the
  request is for). The browser's cookie, Origin, Referer, Authorization and the backend token never
  go to Vite: the gateway's proxy to the backend and its proxy to Vite share no code that holds the
  token. A page request that says it has a body is refused.
- **The answer is filtered.** The browser gets Vite's type and length, the fixed headers
  (`no-store`, `nosniff`, isolation) and the dev policy; never a cookie, a policy, a CORS header or
  a caching header of Vite's. A redirect, a 401 or a 407 is the fixed 502, so a `Location` never
  reaches the browser, and a browser that leaves ends the request to Vite.
- **The relaxed policy is a separate constant**, `DEV_CONTENT_SECURITY_POLICY_DIRECTIVES`
  (`src/security-headers/security-headers.constants.ts`), documented line by line there. It is
  the production policy with three differences: inline script and inline style are allowed (React
  Refresh's preamble and Vite's style injection and error overlay need them) and Trusted Types is not
  required (the overlay assigns `innerHTML`). Eval is still refused, `connect-src` is still
  `'self'`, so the page can open a socket only to the gateway. `securityHeaders({ devServer: true })`
  is called by the page proxy and by nothing else; the fixed answers (403, 404, 502) and the API
  keep the production policy.
- **The hot-update socket is a class of the table**, `dev-socket`, judged by the same checks plus a
  session before a byte goes to Vite: one `Host`; an Origin that is the gateway's own and is
  required (a page cannot choose or omit it in a WebSocket handshake, which is what keeps another
  site out); Sec-Fetch-Site `same-origin` when it is sent; the path `/` (with Vite's token in the
  query); a live session cookie. Chrome sends no Sec-Fetch-Site on a handshake, which a run in a
  real Chrome showed, so the header cannot be demanded as it is on the API. The handshake the dev
  server gets is written from nothing: its Host, the upgrade, and a key, a version `13` and the
  protocol `vite-hmr` or `vite-ping`, each of the shape Vite's own client sends. Any other
  handshake, and any refusal, drops the connection with no answer.
- **The socket ends with its session.** It is tied to the session like an event stream: a logout,
  the end of the session or the gateway closing destroys it, and either side ending ends the other.
  The dev server's `101` answer is passed on as it is written; it is the developer's own server.
- **The sockets are bounded.** A session holds at most `maxSocketsPerSession` (8) sockets and loses
  its oldest when it opens another; a socket that carries no byte for `socketIdleMs` (120 s,
  where Vite pings every 30) is ended, and so is one that carries more than `socketMaxBytes`
  (16 MiB, both directions together, the dev server's `101` included). All three are `limits`
  of `startGateway`, and a test with small values sees each act alone; before them one session
  could hold thousands of sockets, each unbounded.
- **The first load has no hot-update socket.** Vite's client opens its socket when it loads, before
  the page has traded its launch code for a session, so the gateway refuses it, and the client's
  fallback to Vite's own port is refused by `connect-src 'self'`. That prints two errors in the
  console of the first load. A reload, which has the cookie, connects.

What dev mode does not defend: another local process can read the page's own source and its
dependency bundle from the gateway without a session (not the rest of the app, and not Vite's
port: that is Vite's own, reachable by any local process, which `server.fs` narrows but cannot
close). A browser other than Chrome may send other headers on a handshake; the checks refuse what
they do not recognise, so the worst case is no hot updates. `vite-ping`, the handshake of the
client that polls for a restarted server, is allowed by shape from Vite's own client source; the
real run did not exercise it.

Known limits of dev mode, by design and not fixed here:

- **No global cap on hot-update sockets.** The cap is per session, and a session needs a one-time
  launch code, so the number of sockets is bounded by the number of codes issued, not by a limit of
  its own.
- **A TypeScript error in the page's source is an unauthenticated 500 from Vite.** Vite answers a
  module that fails to compile with an error page that names absolute paths of the machine. The
  gateway passes it on because the module is on the allow-list and the page's own source needs no
  session. It is dev mode only, and loopback only; the set that needs no session is readable by
  any local process, as said above.

## What this does not cover

An `Authorization` echoed by a backend is cut by the response scan only in its literal form: the
token encoded, split up or compressed by the backend would pass. A session cookie can be replayed
by another local server the browser contacts (cookies ignore ports). A request whose connection
node:http refuses (a bare 400, a 431, a 408 from a timeout) never reaches the checks, so its answer
has none of the security headers. The tests send HTTP by hand and run the page's code in jsdom,
which proves the bytes and the logic and not how a browser treats them. The production page was
loaded once in a real Chrome (headless, driven by a script that is not in the repository) under
this exact policy, Trusted Types included, with no policy violation and no console error. Dev mode
was run in the same Chrome against a real Vite dev server: the dev policy served, hot updates
without a reload after the first one, and a socket from another local origin, or from the same
origin without a session, refused. No other browser was tried, and a browser that does not enforce
Trusted Types or Fetch Metadata is outside what this document claims.
