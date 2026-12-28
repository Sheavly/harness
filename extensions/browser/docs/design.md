# Design

How the browser extension works inside, and why. It grows with each part that lands.

## The threat model

The model drives a real browser on pages nobody vetted, on the user's machine and network. So
every page, redirect, header, script, tool input and URL is treated as hostile, and every check
fails closed: when a decision cannot be made, the answer is no.

## Settings

All settings are declared in `sheavly.json`. None can hold a credential (the manifest check
refuses such names), and each is a `user` setting: a repository's own settings file cannot widen
the allowed origins, choose the program to launch or turn the window on.

| Setting                        | Default | What it does                                                          |
| ------------------------------ | ------- | --------------------------------------------------------------------- |
| `browser.headless`             | `false` | Run without a window. A machine with no display falls back to it.     |
| `browser.ask-before-visit`     | `false` | Ask before the first visit to each origin; off means nobody is asked. |
| `browser.allowed-origins`      | empty   | Origins that need no approval; never overrides the built-in policy.   |
| `browser.blocked-origins`      | empty   | Origins that are always refused; wins over the allowed ones.          |
| `browser.executable-path`      | empty   | The browser program; empty looks in the usual places.                 |
| `browser.max-page-bytes`       | 50000   | The most bytes of page text returned to the model.                    |
| `browser.max-screenshot-bytes` | 1000000 | The most bytes of one screenshot returned.                            |
| `browser.max-pages`            | 1       | The most pages open at once.                                          |
| `browser.action-timeout-ms`    | 15000   | How long one action may take.                                         |

## Which URLs may be visited

`decideUrl({ url, blockedOrigins })` in `url-policy/` answers `{ allowed: true, origin, url }` or
`{ allowed: false, reason }`. It is pure: it imports only its own files (a test holds that: nothing
else, not even the standard library's network or file modules), starts no browser and makes no
request. The reason is one fixed code
(`invalid-url`, `url-too-long`, `scheme-not-allowed`, `credentials-not-allowed`,
`local-host-name`, `non-public-address`, `blocked-origin`), never the URL, so a refusal can be
logged, shown and sent to the model without leaking a query.

- **Scheme.** Only `http` and `https`, and the exact page `about:blank`. `file:`, `data:`,
  `javascript:`, `blob:`, `ftp:`, `chrome:`, `view-source:`, `ws:` and everything else is refused.
- **Parsed, never matched on the raw text.** The decision is made on `new URL(...)`: the parser
  turns `2130706433`, `0177.0.0.1`, `0x7f.1`, `127.1`, percent-encoded and full-width digits and
  IPv4-mapped IPv6 into their real address first. A URL with a space, a control or format
  character, a line separator or a backslash is refused outright, because a browser strips or
  rewrites those and a parser would then disagree with it. A URL over 2048 characters is refused.
- **Credentials.** `http://good@evil` is refused whatever the host.
- **Hosts: three classes.** Every address is `loopback` (`localhost`, `*.localhost`, 127/8, `::1`),
  `lan` (10/8, 172.16/12, 192.168/16, IPv6 unique-local `fc00::/7`, and the names `*.local`,
  `*.lan`, `*.internal`, `*.home.arpa`, `*.test` and any name with no dot) or `public`. All three
  can be visited by the agent, each origin (port included) after the question. Never reached, by
  anyone: link-local 169.254/16 and `fe80::/10` (cloud metadata), the AWS IPv6 metadata range
  `fd00:ec2::/32` (compared on the parsed groups, so every spelling is caught), carrier-grade NAT
  100.64/10 (with 100.100.100.200), this-network 0/8 (`0.0.0.0`, `::`), documentation,
  benchmarking, multicast and reserved ranges, and the names `.localdomain`, `.intranet`, `.corp`,
  `.home`, `.private`. A decimal, octal or hex spelling of 127.0.0.1 is read by the URL parser into
  127.0.0.1 before it is judged, and an IPv4-mapped IPv6 address is the IPv4 address it holds, so
  `::ffff:127.0.0.1` is loopback and `::ffff:169.254.169.254` is refused. Other IPv6 is public
  only inside global unicast (`2000::/3`), minus documentation and protocol-assignment ranges.
- **Who may reach what (three levels, as in Private Network Access).** A request carries a
  `reach`, the narrowest class of every document that could have made it: a public page reaches
  only public addresses, a LAN page LAN and public ones (never this machine), a page on this
  machine all three. A redirect chain takes the strictest: after a public hop no LAN or loopback
  hop, after a LAN hop no loopback hop. The agent itself, with a tool call, reaches all three.
- **Origins.** The canonical form is `scheme://host[:port]`: lower case, punycode host (so a
  look-alike name is shown as `xn--...`), no trailing dot, default port left out. `example.com.`
  and `example.com` are one origin, so a block entry cannot be dodged with a dot.
- **The block list wins; the allow list skips only the question.** `blockedOrigins` always
  refuses. The allow list (`browser.allowed-origins`) is not an input of `decideUrl` at all: it is
  read after the policy has allowed a URL, only to skip the approval: an allowed
  `http://localhost:3000` or `http://192.168.1.20` is visited without a question, and an allowed
  metadata address is still refused. `parseOriginList` reads either setting into canonical
  origins and counts the entries that are not an origin (no path, query, fragment or credentials
  allowed); the caller reports those, because a block entry that is dropped blocks nothing.
- **Visit the answer, not the question.** An allowed decision carries `url`, the normalised
  address (no fragment, no trailing dot). The string that was checked is never the one visited.

What the policy cannot see: a name that resolves to a private address (`127.0.0.1.nip.io`, a
rebinding name). That needs the network and is handled where the browser connects, not here.

## Asking before a new origin

`OriginApprovals.check({ url, tool, callId, signal })` in `approval/` is the one gate a visit
goes through, in this order:

1. **The policy.** A URL the policy refuses, or a blocked origin, is refused and nobody is asked.
2. **The session's memory.** An origin the user allowed for the session is not asked twice; an
   origin the user refused stays refused for the session, and is not asked again.
3. **The allowed origins** (`browser.allowed-origins`) and the blank page need no question. This
   comes after the policy, so an allowed metadata address is still refused.
4. **The question**, through the `APPROVALS` service (grants `approval:request` and
   `approval:keep`), offering approve (this visit only), allow for the session (what it keeps is
   the origin) and skip. The question names the tool and the origin and nothing from the URL's
   path, its query or the page, and a look-alike name is shown in its punycode form. "This visit"
   is the whole tool call: the gate is consulted for the address before it goes, again for the
   request and for each redirect, and a yes for once covers all of them and nothing after the call.

It fails closed. When no UI can answer (`canAsk` is false), when the approvals service throws or
rejects, when it never answers within `APPROVAL_TIMEOUT_MS` (the question is withdrawn), when the
tool call is cancelled, or when the answer is anything but a clear approve or allow for the
session, the visit is refused. Only a real answer is remembered: a failure or a time-out is not a
denial, so the next visit asks again. A throwing approvals service is reported through the
extension's problem callback, with the visit refused and the run going on. Visits to one new origin
that arrive together share one question, and it is withdrawn when the last of them is cancelled.

Each browser has a gate of its own (`forAgent`) over the user's answers, which the gates of all
agents share: what the user allowed for the session or refused applies to every agent. What an
agent itself visited (the origins it named when nobody was asked, which count as the page itself in
strict mode) is kept by its gate alone, and so are its questions, which are attributed to its
session (`sessionId` of the approval request), so the user is told which agent asks and a question
goes away with that agent.

## One door to Playwright

`driver/playwright-driver.service.ts` (the launch), `driver/playwright-browser.service.ts` (the
running browser), `driver/playwright-page.service.ts` (a page), `driver/playwright-page-guards.service.ts`
(what every page is held to), `driver/playwright-page-viewport.service.ts` (the size the agent set),
`driver/playwright-request.service.ts` (who made a request) and `driver/playwright-stream.service.ts`
(which requests the browser makes itself) are the only files that import
`playwright-core` (apart from the types of `driver/playwright-page.types.ts`); everything else talks to the `BrowserDriver` port
(`driver/browser-driver.types.ts`), and the unit tests use a fake behind it. They are `service`
files (they own the browser) because every module file has one of the repository's file kinds, and
they are named `playwright-*` so one rule can say where Playwright may be called. A browser that
cannot start is a `BrowserUnavailableError` with a fixed message: it names no path and repeats
nothing the library said. The program is the one the `browser.executable-path` setting names, or
the first of the usual places (`WELL_KNOWN_BROWSERS`); the extension reads no environment
variable, and never downloads a browser.

## The rules of the Fetch standard

A response the extension hands the browser (`route.fulfill`) is not checked by the browser: it takes
away the CORS check, and a request Node makes carries only what Node puts on it. So a page could read
what plain Chrome would have refused it (a response of another origin with no `Access-Control-Allow-Origin`,
or what a redirect to such an origin answered, shown under the first address) and the cookies of the
jar went with every request. The rules are therefore held to here, in `fetch-rules.utils.ts` and one
`FetchChain` for each request:

- **What the route shows.** The `Origin` the browser would send, the cookies it would send (so its
  credentials mode, SameSite and Secure rules are already applied) and the kind of resource. It does
  not show the credentials mode, the redirect mode or the fetch mode. What cannot be told is read
  strictly: a request with no cookie is one without credentials, a request that carried a cookie is
  taken as one that included credentials.
- **Cookies.** The first request goes out with the cookies the browser put on it, no more (the jar
  is not added). A later hop of a redirect is sent the jar's cookies for its address only when the
  request had cookies and every address so far, that one included, is of the document's own origin;
  the cookies a redirect response sets are kept on the same terms (a visit, a navigation, keeps
  them). A partitioned cookie (CHIPS) belongs to one top-level site, which a request the driver
  makes itself does not say, so none is ever added to such a request: one of another partition would
  cross to a site that was never given it. This was measured (a frame of one site set a
  partitioned cookie; a page of another site fetched an address that redirected; the second hop,
  made by the driver, carried the cookie of the first site's partition before this, and carries
  none now). The cost is that a partitioned cookie is not sent on the later hops of a redirect
  chain, where the browser would send it within its own partition; and a `Set-Cookie` of a
  redirect response that says `Partitioned` is not kept, since kept without its partition it
  would be an ordinary cookie, sent to every site. The same was found for every response the
  driver hands to the browser, which is every response of a page that is not served through the
  proxy: a `Set-Cookie ... Partitioned` header on such a response (the browser keeps the cookies
  of a handed-over response without the partition of the page that asked) made the cookie one
  that a page of another site sent, on a fetch with credentials, an image with
  `crossorigin=use-credentials`, a script, a beacon and an event source (measured; a cookie set by
  script is kept in its partition and is not sent). The driver now leaves a `Partitioned` cookie
  out of the response it hands over. Cost: a site that sets a partitioned cookie by header, on a
  response served here, gets none (a widget in a frame that keeps its state in one); one that sets
  it by script keeps it. A response of the proxy is the browser's own and was not tried.
  The cookie header of the first request is the browser's own and was measured to carry no cookie
  of another partition.
- **Reading.** A request in CORS mode that goes to another origin than its document's is read by the
  page only when the response names the origin (`Access-Control-Allow-Origin`), or `*` for a request
  with no cookies, and `Access-Control-Allow-Credentials: true` when it had cookies. This is held for
  every hop of a redirect, so what a redirect to another origin answered is never read under the first
  address. A request that fails it is refused (the browser gets a failed request).
- **Preflight.** A cross-origin request in CORS mode that needs one (a method other than GET, HEAD
  and POST, a header the page set, a content type that is not a simple one) is sent only after a
  `OPTIONS` made here has been allowed. This is asked of every hop of a redirect that is of another
  origin than the document's, and for what the page asked (its method and the headers it set), not
  for what the hop is: a redirect turns a request into a GET and leaves the page's headers behind on
  another origin, so the hop would look plain while the browser, which keeps them, asks the server
  of the new address first and sends nothing when it does not allow it. Tested on the buffered path
  and on the streamed one (the proxy), and against plain Chrome with a page header and with a
  method; both agree where the server does not allow it.
- **The redirect mode and the fetch mode are not shown, so they cannot be honoured.** Measured: the
  route sees no `Sec-Fetch-*` header, and a fetch with the default mode, `redirect: 'manual'`,
  `redirect: 'error'`, `mode: 'same-origin'` and an XHR reach it with the same headers. So a
  `manual` or `error` request is followed like any other (the page gets the final response where
  Chrome gives it an opaque redirect or a failure), and the hop after the redirect is made, under
  the guard, the narrowing of reach, the CORS rules, the preflight of the hop and the cookie rules
  above. What this does more than Chrome: one more request, to an address the guard allowed, whose
  answer the page can read only where the server names its origin (so with an ordinary fetch it
  could read it as well). What would honour the modes is to hand the redirect to the browser, which
  was tried and cannot be used: a redirect that is fulfilled is followed by the browser without
  asking the route, so the next hop would not be put to the guard. It is left as it is, and said.
- **Tainting.** A chain that left the document's origin and went on to a third origin sends
  `Origin: null`.
- **Where the driver is stricter than plain Chrome** (the differential test lists them): a
  cross-origin redirect hop of a request that had cookies is sent none and its answer needs
  `Allow-Credentials` (Chrome clears credentials for a same-origin-mode hop and does not ask); a
  chain that was tainted and is read by a server that echoes `null` is refused. A request that
  Chrome would send with a `crossorigin` attribute (an image or a script) is not in CORS mode here,
  since the route does not show it, so it keeps today's rules (the URL policy and the guard).
- **A request that is not in CORS mode is followed out of the origin of the page, bare.** An
  image, a stylesheet, a script, an audio or video, an object or a preload of the page's own origin
  whose server answers with a redirect to another origin loads, as it does in plain Chrome. Every
  hop passes the URL policy, the block list, the reach levels and the page floor, and strict mode,
  before anything is sent. Once a hop has left the document's origin, what is sent is only what the
  browser sets for every request: no cookie (neither the jar's nor the browser's own first-hop
  one), no `Authorization` and no header the page set, and the `Set-Cookie` of those hops is
  stored by no one (not by the jar, and the answer given to the browser has none). The same holds
  for a request in CORS mode, once the chain has left the origin the request began at (also when
  it came back): the browser reads the answer as the answer of the
  first address, so the headers of it that act on that origin are not given to it
  (`ORIGIN_ACTING_RESPONSE_HEADERS`): `Set-Cookie` and `Set-Cookie2` (a cookie planted for the
  page's host), `Clear-Site-Data` (wipes its cookies and storage; honoured on a loopback page),
  `Strict-Transport-Security` (pins the host), `Service-Worker-Allowed`, `Accept-CH` and
  `Critical-CH` (client hints), `NEL`, `Report-To` and `Reporting-Endpoints` (reports of the page
  go to the other origin), `Refresh` and `Link` (navigate or preload for the page), and the
  `Content-Security-Policy` headers (a report endpoint of the other origin). A chain that stayed
  keeps them, and so keeps its cookies. The answer
  cannot be kept opaque from here: handing the redirect to the browser was tried, and a redirect
  that is fulfilled is followed by the browser without asking the route (the load of the next hop
  failed, the browser having no network of its own), so no later hop would be put to the guard by
  this way. The route does not show a `crossorigin` attribute either, so such an element that
  starts on the page's own origin is served the same way: bare, and not held to the CORS check
  that Chrome would apply. Anything in CORS mode (a fetch, an XHR, an event stream, a font, and a
  request with an `Origin`) is held to the rules above as before, and a credentialed read across
  origins stays refused. The differential test records the pixel and the rules read as a known,
  owner-accepted difference (`ACCEPTED_READS`) and still asserts that the server of the other
  origin was sent no cookie or `Authorization`; `playwright-driver.redirect-out.real.test.ts`
  loads each kind in real Chrome.
- **Test.** `playwright-driver.differential.real.test.ts` runs the same page in plain headless Chrome
  and through the driver (fetch with each credentials mode, no-cors, preflighted requests, XHR,
  images, event streams, redirects and a chain across three origins, against servers that allow
  nothing, the origin, and anyone) and fails when the driver reads or sends more than Chrome.

## One browser per agent

`BrowserFleet` holds one `BrowserSessions` for each agent session that calls a browser tool (the
main session and each sub-agent, found by `context.session` of the call). `BrowserSessions`
starts its browser on the first use, as background work of the kind `browser.session` (a service:
never awaited, never held open for) owned by that agent's session, so it is a node under that
agent that a user can see and stop. A second use by the same agent reuses it. It ends, and its
profile folder is removed, when its work is cancelled, when its session ends or is released (the
fleet hears it through `SESSION_INFO.onLifecycle`, and the session's own end cancels its work
too), when `close()` is called (`browser_close`), when the extension is deactivated and when the
browser itself crashes; the next use starts a new one. A session that ended gets no new browser.
The host disarms the task scope before `deactivate`, so deactivation stops the browsers through
the fleet's own abort and not through the scope. Calls of one agent take turns on its own page;
agents never wait for each other.

Each browser has its own Chrome process, fresh profile, page, document floor, stream proxy and
tickets, console log and size and touch settings; nothing of these is module-level state, and the
network (`pinnedNetwork`) holds none. The sweep of stale profiles removes only a folder whose
owner file names a process that is gone, and the owner file of every browser of this process names
this process, so it never removes the folder of another live browser in the same process (a test
checks it). Logins and cookies are not shared between agents: an agent that must be logged in logs
in itself. Shared for the conversation: the user's answers (`allow_session` and denials), the allow and
block lists and the settings.

At most `MAX_BROWSERS` (4) browsers are alive at once, because each is a whole Chrome process
tree and the number of parallel sub-agents must not decide the user's memory. A browser holds a
place from before it starts until its process is gone and its profile removed. A call that needs a
new browser past the limit fails at once with a fixed message telling the model to close one
(`browser_close`) or wait; nothing queues. One place is kept for the main agent: sub-agents
together hold at most `MAX_BROWSERS - 1`, so parallel sub-agents cannot leave the main agent
without a browser (their message says so). `browser_close`, an agent ending and a crash free a
place. A call whose session ends while its browser starts, or while the call runs, fails as a
closed page and never reports success.

The profile is a new folder in the temp folder (mode 0700) for each browser, never reused and
never read from the settings: no cookie, storage or login outlives the browser. The browser is
closed with a grace, then killed with its whole process group. A host that is killed without a
chance to clean up leaves no browser behind: Playwright talks to it over a pipe, and the browser
ends when the pipe closes (a test kills a host and waits for that). The profile folder of such a
host stays in the temp folder until the next browser starts: each folder holds a file naming the
process that made it (`sheavly-owner.pid`), and the next start removes the `sheavly-browser-*`
folders it is sure about and no others: a real folder (never a link) owned by this user, whose
owning process is gone, and whose browser, if its lock names one, is gone too. A folder with no
such file, one whose owner may be alive, and another user's folder are left. A process id that has
been given to another process since counts as alive, so that case leaves a folder, never removes
one that is in use. The owner file is opened without following a link and without waiting (a FIFO
of that name would hold a plain read for ever), must be a regular file, and at most 32 bytes of it
are read; anything else leaves the folder. The sweep is a courtesy: a folder it cannot list or
remove is left, every failure of it goes to `onProblem`, and a launch waits for it at most three
seconds (it goes on by itself after that), so it can never block or fail a launch.

## Every request goes through the guard

All traffic of a page is served by the extension, never by the browser:

- `context.route('**/*')` takes every request (document, frame, script, image, fetch, XHR). Each
  is put to a `RequestGuard` first, and a refusal is aborted: the address is never contacted.
- The request is then made from Node over a connection pinned like `web_fetch`'s (the name is
  resolved once, every address must be public, and the connection is pinned to what was checked;
  `pinned-network.helper.ts`), and its answer is handed to the browser (`route.fulfill`). The
  pin covers every checked address, not the first, and the connection tries them in turn, so a
  host that lists an IPv6 address first is still reached by its IPv4 address on a machine with no
  IPv6 route (pinning only the first address failed on exactly that: Hacker News, Wikipedia and
  Cloudflare could not be loaded here). A name that resolves to a private address, and a DNS
  rebinding between the check and the connection, never reach the browser's network: this closes
  the gap the policy alone cannot see.
- Playwright does not route the redirect hops of a request it lets the browser make. So a redirect
  is never left to the browser: a script, image or fetch follows its redirects in the extension,
  each hop put to the guard before it is sent; a document's redirect is answered with an empty
  page, and the page object then visits the target as a new navigation, through the guard (a
  redirect inside a frame just ends there). The empty page, not an aborted request: an abort
  commits the browser's error page, which landed in the middle of the next hop of a chain
  (`http://wikipedia.org` goes through two). A hop limit bounds it. A 307 or 308 of a request with
  a body is refused.
- The size of a response is bounded (declared or not), a request has a time limit, and a hung page
  does not hold a call: every wait on the browser library is bounded.
- The browser is started with no name that resolves (but the proxy's own address, `EXCLUDE
127.0.0.1`) and the extension's own proxy as its only proxy, loopback included. A connection a
  page can make with no request (a preconnect, a prefetch, a worker's socket) goes to that proxy
  and is refused: it forwards nothing without a ticket (below). A test starts a raw browser with
  the same arguments and shows a decoy server is never connected to while the proxy counts the
  refusals.
- **The WebSocket relay (`websocket-relay.service.ts`).** The browser has no connection of its
  own, so a socket a page asks for is a mock whose other end is made here: through the same guard
  and the same pinned network as every request, with the `Origin` of the page and the subprotocols
  it asked for (Vite's `vite-hmr`), text and binary messages, and the close codes both ways (a
  code that only describes a state, 1005 or 1006, is sent as a normal close). The route has no
  frame, so the page is the unit: a socket reaches no further than the narrowest document the
  page holds and its floor, and a public page, a popup, a frame that is public, a retired page and
  a worker (whose socket the browser makes itself and the proxy refuses) get nothing. It carries
  `ws:` to a local address only. Bounds: 16 sockets at once, 1 MB a message, 64 queued messages
  and 4 MB waiting to be written before the server answers, and a socket ends with its page (a
  retired or closed page ends its sockets in the same call). A socket is counted until its
  connection is really gone: a close is asked for and the connection is destroyed after one
  second whether the server answered or not (a server that ignores a close does not keep a
  connection of ours open, and the cap cannot be got around by closing), and a page that goes away
  or a browser that closes destroys its connections at once (the dispatcher no longer owns the
  connection of an upgrade, so its sockets are tracked as they are opened). That tracking is a
  contract of the network the relay is given, and it is enforced twice: a socket whose connection
  was not handed over is closed before it carries anything and the host is told (so a network
  that forgets cannot leave connections open behind a relay that believes it ends them), and both
  networks that exist (the extension's and the fixture's of the real-browser tests) are tested to
  hand over every connection they open. A real browser, a raw server that never answers a close
  and 200 sockets opened and closed by a page left no connection and no file open, and none after
  the browser was closed with sockets open; the same test on a network that does not hand over
  its connections left every one of them open. What the server sends the page goes in batches of
  4 MB: past one, the connection is no longer read (TCP holds the server back) until the page has
  said it took them, which it does by running a call in every frame of the page after them (what
  is sent to a page runs in the frame that opened the socket, in order, so the call returns after
  them), and a page that has not said so in 10 seconds loses its socket (1013). So what waits in
  this process is one batch, however slow the page is. Measured in a real Chrome with a raw server
  and the production network: a gigabyte pushed at a page that reads it took 25 seconds and the
  host's memory rose by 216 MB at most (before: 420 MB pushed took it to 3.2 GB), and a gigabyte
  pushed at a page that does nothing for 20 seconds rose it by 11 MB, the server having written
  a few batches before the socket was closed. A socket opened by a frame of another site (a
  frame in a process of its own) is not tried: the call that says the page has taken what was sent
  runs in every frame, which should cover it, but no test shows it. A frame that cannot run that
  call because it was navigated away (its context is gone) is not a page that stalls: the call
  failing there is left out of the wait, and only one that does not return in time loses the
  socket. It was found that one failing call ended the socket (an iframe that reloaded every 60 ms
  made a socket lose it after 5 MB), and a test now has such an iframe while 30 MB is pushed. What the page sends the
  instant its end opens is kept, since the library drops what no handler is there for. Tested with a real Vite
  server: an edit of a file updates the page without a reload, for a page on this machine and one
  on the local network. Webpack's dev server and Next are not tried here.
- **The ticketed proxy (`stream-proxy.service.ts`).** A fetch, an XHR or an event stream to a
  local address (this machine or the local network, over http) is made by the browser itself, so
  what the server sends reaches the page as it comes. The guard decides first, as for every
  request. The route then makes a ticket for exactly that method and address (16 random bytes,
  used once, valid 15 seconds, at most 256 waiting) and lets the browser go on with the ticket as
  a header, set after the page's own headers. The proxy is a listening socket on the loopback
  address, the only one the extension has. It forwards nothing without a valid ticket for the
  very request, from a page that is still current (a retired or closed page's tickets and streams
  end in the same call); it never tunnels (`CONNECT` gets a 403) and never upgrades; it refuses
  its own port as a target, however written (the port is the proxy's and the host is on this
  machine: any spelling the URL parser normalised, a name of this machine, any address of the
  loopback range); it takes the ticket off before the server sees the request; and it
  logs nothing (a refusal is only counted). The page cannot read a ticket: it is added below the
  page's reach, to a request the page cannot see, and a ticket the page invents is one nobody made.
  A redirect is never passed to the browser (the browser follows a continued request's redirects
  without asking anyone): the proxy follows it itself, hop by hop, under the same guard and the
  same reach (the narrowest address passed so far), with the same rules of the Fetch standard as
  the buffered path ("The rules of the Fetch standard"): a hop of another origin than the document's
  is read by the page only when the server allows it, which Chrome cannot check for a response it
  is given under the first address, so an ordinary fetch of a local app that redirects works as before, and a hop the
  guard refuses ends the request with a 403. The response is decoded in the proxy (gzip, deflate,
  br; another coding is refused) so what is counted is what the page gets. Bounds: 16 streams at
  once per browser, 5 minutes of silence, `maxResponseBytes` per 10 seconds per stream, a request
  body of at most 8 MB (it is read whole so a redirect can send it again), and backpressure all
  the way, nothing is buffered beyond what the next step takes. Public addresses stay on the
  buffered path in Node, held to size and time; local https stays unsupported (a tunnel hides the
  method and address a ticket is for).
  Connections the proxy does not know are bounded too: one that has not sent its headers within
  5 seconds is closed, and no more than 32 connections that have not yet shown a ticket are kept
  (the oldest is dropped for the next), so another process on this machine that opens connections
  and says nothing cannot take the places the browser needs; the browser's own connections show a
  ticket with their first request and are not counted among them. Measured with a real Chrome
  whose page opens 80 requests on new connections (rounds of 24, 32 and 24 that each need a
  connection of their own) while other processes hold connections to the proxy and open each again
  the moment it is closed: 300 sockets of one process that say nothing, 300 that send a request
  the proxy refuses, and 900 of three processes that do, every request of the browser was
  answered. A proxy asked for a login by the browser (credentials only the browser knows) was
  considered and not made: a credential is checked in the first request of a connection, as a
  ticket is (and a ticket is for one request, which a shared credential is not), so it ends
  nothing at accept, and the places are already held for the browser by the count. What would
  hurt the browser is shown by two changes that fail these tests: no room for connections that
  have not shown a ticket yet, and a limit of connections lower than the browser needs. The
  proxy takes one connection per turn of its event loop, and reads the browser's first request
  within two, so a burst of connections cannot drop the browser's before its ticket is read (a
  trace of the order, not a guarantee of the platform).
  What moves from Node to the browser for these requests, and how each guarantee is kept: cookies
  are the browser's own jar (a `Set-Cookie` of a streamed response is stored by it, the cookies of
  a redirect hop are added and kept by the proxy as before; but the final answer of a chain that
  left the origin the request began at, or went through another and came back, is given to the
  browser without the headers that act on an origin, `Set-Cookie` and `Clear-Site-Data` among
  them, as in "The rules of the Fetch standard", since the browser would apply them to the page's
  own host; `playwright-driver.stream-planting.real.test.ts` shows it); CORS and credentials are applied by
  the browser itself (preflights are answered by the library and never reach the proxy);
  the guard, strict mode and the block list are asked for every address, the first and each hop;
  and the size limit becomes a limit per window.
- **WebRTC** is the one thing a page can use that is not a request, because a page may name any
  STUN or TURN server and send it UDP, which neither the proxy nor a route sees. In Chrome 153
  `--force-webrtc-ip-handling-policy` does nothing for this (measured: ten datagrams reached a
  decoy). `--webrtc-ip-handling-policy=disable_non_proxied_udp` (no `force-`) does, and so does the
  same policy as a preference written into the fresh profile before the browser starts; both are
  used. A test with a real decoy UDP socket and TCP server (for TURN over TCP and `turns:`) counts
  zero packets and zero connections with them, and counts them without (so the test can see what
  it looks for). As a third line only, a script run before the scripts of every page and frame
  removes `RTCPeerConnection`; it cannot reach a worker (a page has none that holds the object)
  and is not relied on.
- WebSockets are never connected: the page is told the socket closed. A service worker is not
  loaded or run: Playwright's `block` lets a page call `register` but never fetches or runs the
  worker's script (measured in a browser with no proxy against a local server: with `allow` the
  server is asked for the script and for what the worker fetches, with `block` it is not). In the
  driver the closed proxy would refuse the script too, so the server sees nothing either way; what
  tells the modes apart is the call itself: with `allow` it is rejected within a second, with
  `block` it is never rejected (left pending or answered at once). A test through the driver pins
  that, and fails with `allow`. Downloads are
  denied by the context and by a profile preference, and a download that is started anyway is
  cancelled and reported to the host; a test watches the profile and the temp folders for the
  file while it happens. `alert`, `confirm` and `prompt` are dismissed, `beforeunload` is accepted
  so a page cannot hold the agent; permission prompts are denied by the browser. A popup is closed
  at once, and a flood of them ends in the one page the browser has. The chooser of files that a
  click on a file input opens is taken by the library (it listens for it) and left unanswered, so
  with a window the user's own file dialog never opens over what they are doing and no file is given
  to the page; and `window.print` is replaced, in every frame, by a function that does nothing, since
  with a window the browser would show its print dialog as often as the page asks. A unit test
  shows the chooser is taken and never answered, and a real-Chrome test that no frame has the
  native `print`; that neither dialog opens can only be seen in a window, which no test opens.
- **What a request carries on a redirect.** The browser's own `Cookie` header is never passed on:
  the cookie of every address, the first and each hop, is the jar's for that address alone. A
  redirect to another origin keeps only the headers a browser sets for every request (accept,
  language, user agent, content type, client hints and fetch metadata): `Authorization`,
  `Proxy-Authorization` and every header the page set itself (a token in `X-Api-Key`, say) stay
  behind, the `Origin` becomes `null`, and the `Referer` is cut to its origin and dropped when the
  redirect leaves https for http. Once left behind a header is not given back when the chain
  returns to the first origin. That is stricter than the Fetch standard, which keeps a page's
  own headers on a cross-origin redirect after a preflight; here no preflight is made, so none is
  kept.
- **Memory.** The browser is started with `--js-flags=--max-old-space-size=512`: a page that
  allocates without end dies at that script heap (its tab crashes, the browser and the next page
  go on; a test allocates a gigabyte and a half). Only the script heap is limited. A page can still
  hold a lot in images, layers, WebAssembly and the like, which no browser switch bounds, and the
  size of the window and of a response are the other limits. That is a limit of this design.

**Asking is off by default** (`browser.ask-before-visit`, a user setting, so a repository's file
cannot turn it off or on). Turning the questions off means what it says: the agent opens any
address the URL policy allows, a public site, this machine or the local network, with no question,
by every route (a tool, a click, a redirect, and a page's own navigation, which asking would have
refused as an unknown origin), and it needs no one able to answer. Text on a page can then steer
the agent to open any such address, including local ones, and what it reads there can be sent to a
website the page names; `browser.ask-before-visit` turns the question back on, and a
`browser.blocked-origins` entry, strict mode and the URL policy (cloud metadata, link-local and
shared addresses) hold either way. A public page still cannot reach this machine or the local
network, whatever it does: that is the page's reach, not a question. In strict mode, with asking
off, an origin the agent itself named for a visit counts as the page itself (as one the user
allowed for the session would), so strict mode stays a restriction on what a page loads from
elsewhere. Only that address counts, the first one of the agent's own `goto` (the driver marks it
`named`): not an address a redirect of the visit led to, and not one a page navigated to on its own
during a tool call (otherwise a page could make any origin first party for the rest of the
session). Both are allowed to be visited, as before, and neither is marked; a test shows the
driver marks the address of the visit and neither of those, and a mutation that marks them all
fails it.

What decides, with asking on: a navigation inside a tool call may ask the user about a new origin, for that call. A
navigation the page starts on its own (a timer, a script) is held to the origins already known, and
a script, image or fetch is held to the URL policy and the block list only: asking about every
host a page loads from would fill the user's screen, and a page that was itself allowed may use
what it needs. That last choice is a decision for the owner, not a limit the policy states, and it
has a price, stated plainly in "Known limits"; the setting `browser.block-third-party-requests`
is the way to pay it differently.

**Strict mode** (`browser.block-third-party-requests`, off by default, a user setting like the
others so a repository's file cannot turn it off): a script, image, style, font, fetch, XHR,
beacon, event stream, frame document, and every redirect hop of any of these, is refused before
anything is sent unless its origin is the origin of the page's own address, an origin the user
allowed for this session (`allow_session`), or in `browser.allowed-origins`. Nothing in strict
mode asks anyone: a refusal is a refusal. The URL policy and the block list decide first, so an
address in both the allowed and the blocked list is blocked. Origins are compared whole (scheme,
host and port equal): there is no list of public suffixes here, so a page's own subdomains, its
CDN and another port of its own host are other origins, and a page that depends on them may look
or work worse; nothing here guesses "the same site". A visit the user chose (a navigation of the
page itself) is asked about as in every mode. The decision is `decideRequest` in
`session/request-guard.helper.ts`, shared by the session and by the tests that run it over the
real driver.

What this does not cover: a flaw in the browser itself (a renderer escape), a `blob:` document the
page makes of its own content, a page that reads what it was allowed to load and sends it to a
public host (see "Known limits"; strict mode is what stops it), memory and disk a page uses that
no switch bounds, and the time between a host's death and the next start, when a profile folder it
left is swept. The pinned connection is made by Node, so a hosts file or resolver the operating
system has is the one used, as in `web_fetch`.

## The tools

Fifteen tools (`browser_open`, `browser_navigate`, `browser_snapshot`, `browser_screenshot`,
`browser_click`, `browser_type`, `browser_resize`, `browser_pointer`, `browser_keyboard`,
`browser_select`, `browser_touch`, `browser_history`, `browser_console`, `browser_extract_text`,
`browser_close`) act on the browser of the calling agent. The ways of acting are grouped under an `action` field
(the mouse, the keyboard, the fingers, the history) and not one tool each. The definitions of the
fifteen are 16.7 thousand characters (about 4,170 tokens by characters over four, every field
described, which the served definitions require); the eighteen tools before this were 13.8
thousand (about 3,440), with none of the pointer, touch, key and device options below. An input that does not fit its action (a field the
action does not take, one it needs and has not got, two ways of aiming) is refused with one fixed
sentence and does nothing. The core drops a field a tool does not name before the tool sees it,
so a field that is not offered (a Control modifier on a click) is not refused: it never reaches
the page, which a test shows. Each is a strict zod object over plain fields (`url`, `ref`, `text`, `submit`,
`width`, `height`): never the id of a task or a session. A reference is letters and digits only, because it is the one thing that is put
in a selector.

- **The mouse (`browser_pointer`, `browser_click`).** Every action aims at an element a snapshot
  named (`ref`) or at a point (`x`, `y`, whole pixels of the page area), never both. A point is
  checked against the page area as the page sees it (its inner width and height) before the
  mouse goes near it, and one that is not on it fails with the fixed sentence for a point outside:
  nothing is aimed at a place a page does not have. `hover` moves the pointer; `scroll` is a
  wheel over the middle of the page, by 1 to 5000 pixels one of four ways (600 when none), or
  `scrollIntoViewIfNeeded` on an element; `wheel` turns it by `dx` and `dy` of at most 5000
  each over a point or the middle (a map, a zoomable canvas); `drag` goes from an element or a
  point to an element, a point or an offset, in eight steps, and HTML5 drag and drop works; `path`
  presses at the first of 2 to 50 points, moves through the others and lets go at the last
  (drawing, a game). The button is let go of when the action ends, however it ends. A click is
  left, right (the page gets the context menu, no menu of the browser opens) or middle, one to
  three times (a double click is two clicks and a `dblclick`), held for 0 to 5000 ms (a long
  press), with Shift when asked. Control, Meta and Alt are not offered: with a click they open
  tabs, save a link or open a window. Shift opens a link in a window too, so what opens a window
  is contained as before: the driver closes every window it did not make and refuses its first
  request (a test clicks a link to a new tab with Shift and with the middle button, and the
  server never sees it). What a click, a drag or a hover makes a page do on its own is held to the
  same rules as any click.
- **Keys and options (`browser_keyboard`, `browser_select`).** A key press can reach what a page
  cannot: the browser's own shortcuts and the system clipboard. So `browser_keyboard` takes an
  allow-list, parsed in `key-allow-list.utils.ts` before anything is sent: the named keys (Tab,
  Enter, Escape, Space, Backspace, Delete, the four arrows, PageUp, PageDown, Home, End) or one
  letter or digit, alone or with Shift; with Control or Meta only `a`, `z` and `y` (select all,
  undo, redo); never with Alt (a browser's menus and its history); no function key, no platform
  key, no modifier twice or alone. Refused, with one fixed sentence that names them: a new window
  or tab (Control+n, +t, +Shift+n), closing one, switching (Control+Tab, Control+1), developer
  tools (F12, Control+Shift+i, +j, +c), the page source (Control+u), print (Control+p), save
  (Control+s), open a file (Control+o), downloads (Control+j), history (Alt+Left, Control+h), the
  address bar (Control+l, +k), reload (Control+r, F5) and copy, cut and paste (Control+c, +x, +v:
  the clipboard of the system holds what the user copied, and a window may be theirs). A test
  runs every one of these against the allow-list and the tool. Enter, Tab and the arrows act on
  the page as they do for a person, so a page that navigates on Enter is held to the same rules
  as a click. `browser_select` takes the value or the label of an option (not both, at most 500
  characters) of a native `<select>`; any other element, and an option that is not there, fail
  with the same fixed sentence as an element that cannot be used.
- **Holding and typing (`browser_keyboard`).** `press` is a key or a chord from the list below;
  `down` and `up` hold a key and let it go, and only a key of that list alone or Shift can be held,
  never Control, Meta or Alt (a held modifier is how a shortcut is made); `type` types a text key
  by key with 0 to 200 ms between the keys (a page that reads each key). Typing is not pressing:
  it sends characters, never a chord.
- **History (`browser_history`: back, forward, reload).** A move through the history
  is a navigation the page makes, so it is held to the rules of every such navigation and may not
  go around the rule that a page is never taken to a more private place than a document it has
  run. Before anything moves, the driver reads the address of the entry it would go to from the
  browser's history (this entry, for a reload) and puts it to the guard with the reach of the page
  (the narrowest of the documents it holds and its floor): an address the policy refuses, the
  user has blocked since, or that is more private than the page may reach (a back from a public
  page to a page of this machine, from the local network to this machine) is refused, the page
  stays where it is and the call fails with the fixed sentence for a refused address. The request
  the move makes is then held to the same rule by the route, which is a second layer: with the
  first removed a refused back still never reached the server and left the page in place (both
  are tested). The way to such an address is `browser_navigate`, which opens a new page. That new
  page has no history behind it: a page that replaced another starts at the blank page, and a back
  to the blank page is answered `no earlier page`, never followed. The back/forward cache is
  off (a browser argument the library sets), and a test shows a reload asks the server again, so
  a move goes through the guard. A page that is the answer to a form is never loaded again, by a
  reload or by a move to it: a reload sends the form again (it was seen to), and the agent never
  saw what it would send. The history entry says it (its transition is `form_submit`), and the
  call fails with a fixed sentence before anything moves; a test shows the server is asked once
  by the form and not again by a reload or a move forward to it. Every form submission has that
  transition, so a page that a form of method GET led to is left alone as well: this is the
  stricter reading, the history cannot tell the two apart.
- **The console (`browser_console`).** What the page logged (`console.*`), threw and nothing caught
  (the message of the error, never its stack), and the requests it made that failed or were
  answered with a status of 400 or more, since the tool was last read, which empties it. It lives
  in a ring of 200 entries (the oldest are dropped, and how many is said), each text cut at 500
  characters. A request is a method, an address, a status or the one word `blocked` (refused by
  the browser's policy) or `failed`: the text of the library's error is never shown. The address
  is shown without its query, its fragment and any user name, because a query can hold what the
  page keeps secret (a token) and a log is read by a model that may repeat it; that is the
  default and there is no way to turn it off. A header, a cookie, a body or a ticket is never
  read, so none can be shown (a test gives an entry that carries them and shows none comes out).
  Only the current page is heard: what a page that was replaced goes on saying is dropped. It is
  page content, so it is cleaned as page text is (hidden and control characters removed, tags
  swapped), cut to `browser.max-page-bytes` and given behind the notice that it is data. A
  message of the browser itself about a request that failed (`Failed to load resource`) is in
  it as any console message is. Every address in any text of it, the page's own and the browser's
  (a message about a blocked request holds the whole address), is shown without its query, its
  fragment and its user name, as an address of a request line is; only the first 2000 characters
  of a text are read for that, so a text of any length costs the same (a text of the form
  `a.a.a.…` is quadratic for the pattern read whole, and a test shows it is not read whole).
  **Memory.** The ring is bounded, but the library builds each message whole before the ring sees
  it: two strings of 150 megabytes logged by a page took this process from 155 to 973 megabytes
  (measured, from the main frame; a fresh frame, 300 megabytes more). An init script of the
  context now cuts a string or an error handed to any `console` method to 500 characters before
  the browser takes it: the same page costs 2 megabytes, from the main frame, from a frame it made
  and from `window[0]` (Chrome runs the script in a new frame too, so the bypass by a fresh frame
  that was feared is not there; a test measures all three). **Not covered**, measured, so said: the
  `console` of a worker (a text of 150 megabytes twice cost about 590 megabytes here) and an
  error the page throws without catching it, whose message the browser sends whole (about 370
  megabytes). An init script does not run in a worker and cannot cut what is thrown; closing them
  is the owner's to decide: workers could be turned off for every page (which breaks the sites
  that use one), or the process watched and the browser closed past a size.
- **Size of the page area (`browser_resize`).** `width` and `height` are whole numbers (or come from a
  preset), 320 to
  3840 and 320 to 2160 (`VIEWPORT_LIMITS`), refused outside them before anything reaches the page.
  The driver sets the size the page is laid out in (`setViewportSize`, a call only the driver files
  may make, by the lint rule) and keeps it for the page that takes this one's place when a visit
  to a more private address replaces it; it lasts as long as the browser (a closed or crashed
  browser starts at the default 1280 by 800 again). It does not move or resize a window: with a
  window the size is the page area the agent set, whatever the window is. A browser with a window
  starts with no fixed size, so the page follows the window when the user resizes it (measured: a
  fixed size does not follow, and none does), until the agent sets one. A screenshot is a picture
  of that area; at the largest size the quality is lowered (70, 45, 25, 10) until the picture is
  within the byte limit, and only when not even the lowest fits is it refused with the fixed
  sentence (a page of noise at 3840 by 2160 came to 708 KB).
- **Fingers (`browser_touch`).** A page that handles touch (a map, a swipe, a pinch) needs touch
  to be on: `browser_resize` takes `touch`, `mobile` (the layout of a phone), `device_scale_factor`
  (1 to 4) and the presets `phone`, `tablet` and `desktop`, and the driver turns the browser's own
  device emulation on (`Emulation.setDeviceMetricsOverride` and `setTouchEmulationEnabled`, in the
  the driver files that hold a channel to the browser: the viewport, the fingers and the history
  reader; the lint rule that keeps the library in the driver refuses `newCDPSession` anywhere
  else). Without it a finger fails with the fixed sentence for touch off, and
  an emulation the agent turned on lasts for the pages that take the place of this one. The
  gestures are touch points moved through `Input.dispatchTouchEvent`, as the library's own
  touchscreen does, a step each 16 ms: a tap and a double tap (the click of a tap comes with them), a
  long press (held up to 5 seconds), a swipe or a fling by a direction and a distance or to a
  point, at a speed of 50 to 10,000 pixels a second (a swipe stops for a moment before the finger
  leaves, so it is a drag and not a throw; a fling leaves moving), a two-finger scroll and a
  rotation by up to 360 degrees. A pinch is the browser's own gesture. Measured in a real Chrome,
  with a page that logs what it receives: `Input.synthesizeTapGesture` gives touch and pointer
  events and no click, and `Input.synthesizeScrollGesture` gives no touchmove at all, so neither is
  used; each finger that lands is a `touchstart` of its own, as on a screen. Every point a gesture
  reaches is checked against the page area before the first finger is down (a swipe's end, the
  two fingers of a scroll, the four extremes of a rotation), a gesture takes at most 5 seconds and
  120 steps, the abort is looked for at every step, and the fingers are lifted whenever a gesture
  ends, is aborted or fails. A page that a finger takes to another address is held to the same
  rules as a click.
- **Policy and approval.** `browser_open` and `browser_navigate` hold the address to the URL policy
  and the block list before any browser starts (a refused address starts nothing and asks no one),
  then the visit goes through the guard, which asks about a new origin for that call. A click or a
  typed Enter that navigates is the same guard, for the tool call that did it.
- **Caps.** Page text and the tree are cut to `browser.max-page-bytes` (and say so), a screenshot
  is a JPEG of the window that is tried at a few qualities until it fits
  `browser.max-screenshot-bytes`, and the typed text is limited. A screenshot goes through the
  tool result's `attachments`, which the loop checks and fits for the model in use.
- **Page content is data.** Everything a page wrote (its text, title, address, tree) comes behind
  a fixed notice that it is untrusted and not instructions; the text has every `<` swapped so it
  cannot close or open an envelope, and a title or address is one escaped line so it cannot add a
  line of the result. The descriptions of the tools (in `tools/browser-tools.prompt.ts`) say the
  same. Nothing the page says causes a visit: only a tool call does.
- **Errors.** A failure becomes one fixed sentence by its code (the browser could not start, the
  page did not answer in time, no element has that reference, the website was not allowed ...);
  the text a library, a page or a server wrote is never shown, and an error that is not one of
  ours is reported through `onProblem`. A refused visit says why in a fixed sentence per refusal
  code, never the address. What a tool types is never repeated back.
- **Cancel.** A tool's abort signal stops the wait for the user, the wait for its turn and every
  call on the page; a call cancelled before it begins starts nothing. A call that is cancelled or
  runs out of time also stops what it was doing: nothing long is handed to the library (a held
  button, a typed text, a drag, a gesture), each is a loop of small steps that looks at the signal
  before each one, and the call does not end until the loop has (a second at most), so nothing of
  it reaches the page once the next call begins. What was held is let go of: a button at once where
  it is, which the browser makes a click of (a release with a click count of 0 gives the same, so a
  cancelled hold is a click that ended early); a drag or a path that stops half way is brought back
  where it began and dropped there; Shift after a click; the fingers of a gesture are cancelled
  (`touchcancel`), which gives the page no click. A key held with `down` stays held until `up`:
  that is what was asked. A text typed key by key must be able to finish in 10 seconds (its
  characters times `delay_ms`) or it is refused before the first key, since a call has less time
  than that. A test shows each: typing cut off by a cancel and by the time limit, a press held for
  5 seconds let go of at once, Shift released, a drag dropped at its start, fingers cancelled, and
  nothing arriving after the call returned or during the next.

## Sub-agents get their own browser

The tools are shared with sub-agents through `sub-agent:share`, as the web extension does (the
grant and the `sub-agents` service are in the manifest, and `dependsOn` names `agents`). The share
is the last step of `activate`, so a failed activation shares nothing, and it is revoked when the
extension stops, so a sub-agent started afterwards has no browser tool.

Decision (issue #575, replacing one shared browser): one browser per calling session. Parallel
sub-agents testing a UI moved each other's page away when they shared one. The tools a sub-agent
gets are the same tool objects over the same `BrowserFleet`, and each call uses the browser of the
session that made it, so a visit by any agent goes through the same URL policy, the same block list
and the same approval gate and answers (an origin the user allowed or refused holds for every
agent). The cost is more processes (capped at four) and no shared login: cookies are per browser.

## The closing guardrail

Three executable checks keep every navigation behind the policy.

- `driver/__tests__/navigation-guardrail.real.test.ts` (a real Chrome, headless, against a local
  server that counts what it is asked for) opens a page for each way a page can reach an address:
  a script setting `location`, `location.replace`, `window.open`, a form submitted by a script, a
  meta refresh, an iframe, an image, a script element, a stylesheet, `fetch`, `XMLHttpRequest`,
  `sendBeacon`, a hyperlink ping, a WebSocket, an EventSource and a clicked link, each aimed at an
  address on the loopback interface that the policy refuses. The server must see none of them, and
  no WebSocket upgrade. It also sends the page by server redirect to loopback, `file:`, a private
  address, the cloud metadata address and `data:`, and sends it directly to `file:`, `data:`,
  `javascript:`, `view-source:`, `chrome:`, `blob:` and `ftp:`; each is refused. It is skipped, with
  the reason in the test name, when no Chrome or Chromium is found.
- `tools/__tests__/navigation-guardrail.test.ts` (the fake driver) runs the same table through the
  tools and the session guard: a refused address starts nothing and asks no one, a page cannot
  reach it as a navigation or as a subresource, the block list beats the allow list, and the allow
  list never opens an address the policy blocks.
- `driver/__tests__/one-door.test.ts` scans the production source: `playwright-core` is imported
  only by the driver files, and no other file calls a method that navigates or intercepts. A lint
  rule that does the same in the editor follows in the next change.

Writing it showed that a `data:` or `chrome:` address never makes a request a route can refuse, so
`goto` asked the guard only for web addresses and the page sat on the refused page for a moment.
The page object now asks the guard for every address it is sent to, before it is sent, as well as
the route asking for every request.

Hostile pages (a thousand popups, an endless or two-gigabyte response, a download, an alert loop,
a camera request, a page that tells the model to visit a local address) are in
`playwright-driver.hostile.real.test.ts` and `tools/__tests__/browser-tools.hostile.test.ts`.

## The dependency

`playwright-core` 1.66.1 (Apache-2.0) drives a browser that is already on the machine. It has no
install script and no dependencies of its own, and this extension never downloads a browser: a
missing one is an error that says how to install one.

## Known limits

Because the browser has no network of its own and Node fetches every request for it, a page is not
quite the page a person sees. Checked with the real driver and a system Chrome, on real sites and
against a local server that serves each case.

Real sites: `news.ycombinator.com` (snapshot, text, a click on a link of the same site),
`en.wikipedia.org/wiki/Web_browser` (snapshot and text, both cut at the byte limit),
`http://wikipedia.org/` (an http to https to www redirect chain, then a click through to
`en.wikipedia.org`), `www.cloudflare.com` and `nowsecure.nl` (both load, and a bot-check page is
served its normal content here). `example.com` could not be tried: this machine's resolver answers
NXDOMAIN for it (Node, `curl` and `getent` alike, while a public resolver answers), which is the
machine and not the extension.

What works: gzip and brotli responses (decoded in Node, the encoding headers dropped), redirect
chains of 301, 302 and 307 for documents and for requests a page makes, cookies set by a response
(plain, `HttpOnly`, `Max-Age`) and sent on the next navigation and on a `fetch` the page makes, a
cookie set by a redirect response (see below), and an oversized asset, which is refused alone while
the page goes on.

A page can read the pixels or the CSS rules of an image or a stylesheet that its own origin redirects to another origin, which plain Chrome would not allow it (only a file that can be fetched without logging in, since nothing of the page goes along, and a public page still cannot reach this machine or the local network).

What the default mode lets a page do, which is the biggest limit of all: **a page on an approved
origin can send anything it holds, including text the agent typed into it, to any public origin,
with no question.** Only a navigation of the page itself asks. A script, an image, a `fetch`, an
XHR, `navigator.sendBeacon`, an event stream and a frame at another public address are all held
to the URL policy and the block list and nothing else, so a page, or an advertisement or a script
it loads, can read the page and post it to a server of its own choosing; the closed proxy, the
pinned public connection and the guard stop it from reaching the machine or its network, not from
reaching the internet. Turn on `browser.block-third-party-requests` to close it: then only the
page's own origin, the origins the user allowed for the session and `browser.allowed-origins` can
be reached, at the cost that a page which loads from its own subdomains or CDNs, or from a
partner, looks or works worse (see "What decides"). Strict mode does not stop a page from sending
what it holds to its **own** origin, which the page's author controls, and it does not stop an
origin the user allowed from doing the same.

**Local servers and the local network: who made a request (`reachOf` in the driver).** Probed with
a real Chrome 153: a request at interception shows its frame (`request.frame()`) and the frame
chain up to the main frame, with the url of each document; `Referer` is set by the browser but
absent for `data:` and sandboxed documents, and `Origin`/`Sec-Fetch-Site` are not shown, so none of
the headers is relied on. A subresource (a script, image, fetch, beacon, event stream, also from a
worker) is attributed to its frame, and reaches no further than the narrowest document of the
chain: a public frame inside a page on this machine reaches only public addresses. An empty frame
(`about:blank`, `about:srcdoc`) takes its parent's origin; a `data:` or `blob:` document, a frame
whose url is unknown and a request with no frame are public (what cannot be attributed is public).
A navigation is either the driver's own (a visit of the agent, or the next hop of a chain,
carrying the reach it was allowed with) or one the page made; Chrome does not say which document
made the latter (a frame can navigate its parent or the top page, a window its opener), so it
reaches no further than every document of that page does and than the floor of the page (below).
So a public iframe doing `top.location = 'http://localhost:…'` is refused. The
cost: a page on this machine that holds a public frame cannot navigate to a local address with a
link or a script while that frame is there (the agent's own tool call still can). Local `https`
with a self-signed certificate is refused (the connection is made by Node, which does not trust it).

**A page is never upgraded: the floor, and a brand-new page.** A popup, a frame that removes
itself or the old document of the page can be gone, or still be running, when the request it made
reaches the route, so what exists then cannot say who made it. A page that goes from a public site
to a local one keeps the old document alive until the new one commits, and the browser names both
by the same frame. So a page is never taken to a more private place than a document it has run.
Each page of the driver has a floor: the narrowest reach of every document any of its frames has
run (every document comes through the route, and every frame navigation the browser reports also
counts, so `data:` and `blob:` documents are public; an empty frame takes its creator's). The
floor only narrows and is never reset. A page-made navigation reaches no further than the narrower
of the documents the page holds and its floor. When the agent's own visit goes to a destination
more private than the floor (public to local network or this machine, local network to this
machine), the driver retires the page and opens a brand-new one for that visit, with a new floor:
the old page stops being current in the same call, before anything is awaited, and is closed
after, with every window the driver did not make. Every request whose page is not a current page of
the driver (a retired page, a popup, any other window) is refused outright, whatever its frame
says. A request with no page at all (a worker the browser does not tie to a frame) is a public
page's: a shared worker that outlived a retirement can reach public addresses only, and Chrome ends
it with its last client. Not a rule of timing: it holds however late the old page's requests arrive.
Measured: the reviewer's two probes (a public or local network page looping `location`, and
firing `fetch`, `sendBeacon`, images, scripts and `pagehide`, `beforeunload`, `unload` and
`visibilitychange` handlers while the agent goes to a local page) reached the decoy before this and
do not in 50 runs each, and the popup cases in 50 runs. Page-made subresource requests are
attributed by the frame that made them: a public frame that fetches and removes itself, inside a
local page, reached nothing in 200 runs, so they are not held to the floor (that would break the
API calls of a local page that holds a third-party frame). A redirect of the agent's visit from a
public to a local address is refused (the chain takes the strictest class), and what a click or
typing starts is page-made: it is held to the floor and never gets a fresh page. The cost, in plain
words: moving from a more public site to a more private one in one visit loses the page's in-page
state (sessionStorage, history, scroll, open dialogs); cookies and localStorage stay, they belong
to the browser context. After a public document has loaded anywhere in a page (a third-party
frame on a local page), the page itself cannot navigate to local addresses; the agent's own next
visit opens a new page for that. `Cross-Origin-Opener-Policy` is not relied on (it is ignored on
insecure http origins on the local network) and not added; `Sec-Fetch-Site` is not computed for
the requests Node sends, so a local server sees none.

What does not work, and why:

- **Public streaming responses are buffered whole.** A request to a public address is made from
  Node and its body is read to the end (up to `maxResponseBytes`, 10 MB, and the request time limit
  of 20 seconds) before the page is given any of it. A server-sent events stream (`EventSource`), a
  long poll, video or audio that streams, and a very large download from a public site therefore
  never start: the page sees no event and the call fails at the limit. A single asset over the
  byte cap is refused (a script that large does not run), and the failure is reported through
  `onProblem` only. A local address streams (see the ticketed proxy above), for a fetch, an XHR and
  an event stream; images, scripts, styles and documents are still buffered.
- **WebSockets of a public site never connect.** The page is told the socket closed, at once.
  Chat, live dashboards, collaborative editors and anything that needs a socket to render show
  their "disconnected" state. A page on this machine or the local network gets its sockets
  relayed (below), so a dev server's hot reload works; `wss:` is not relayed.
- **The network client is not Chrome's.** Requests carry Chrome's headers but leave Node's TLS
  hello (measured: the JA3 hash a fingerprint service reports for the driver is the same as for a
  plain Node `fetch`, and it speaks HTTP/2 but not HTTP/3). A site that tells a browser from a
  script by its TLS fingerprint (the bot checks of the large CDNs) may serve a challenge or refuse
  even though the page is in a real browser. None of the sites tried did; that is no promise for
  the others, and a challenge page that needs the browser's own TLS cannot be passed.
- **No proxy.** Node's connection ignores `HTTP_PROXY`, `HTTPS_PROXY` and the system proxy, and
  reads no environment variable on purpose. On a network that reaches the internet only through a
  proxy the extension cannot browse.
- **Cookies are sent as Node sends them.** The cookie header holds every cookie of the session's
  jar that matches the address, and `SameSite` is not applied to a request a page makes to another
  site, so a cross-site image or script is sent a `Lax` or `Strict` cookie a browser would hold
  back. The jar is new for each browser and holds only what the visited sites set, which bounds
  what can be sent, but the deviation is real.
- **A cookie set by a redirect is host-only.** A redirect response is never seen by the browser,
  so its cookies are kept by the extension (`set-cookie.helper.ts`): the `Domain` attribute is ignored,
  so a cookie meant for a parent domain reaches only the host that set it, and a cookie a browser
  would refuse (`Secure` from a page that is not https, a broken `__Host-` prefix, `SameSite=None`
  without `Secure`) is dropped. The cookies of the final response of a request go to the browser
  whole, with the full rules.
- **Redirects of a request with a body.** A 307 or 308 of a POST made by a page is refused rather
  than sent again, so a form that relies on it fails. 301, 302 and 303 become a GET.
- **No prompts of the browser.** HTTP authentication (a 401 with `WWW-Authenticate`), client
  certificates, permission prompts, file pickers and uploads, downloads and `window.open` popups
  are refused or closed, and the page shows what a browser shows without them. A service worker is
  never loaded or run, so an installed web app does not work offline or in the background.
- **A click on an element that is not usable waits out the time limit.** A hidden skip link
  (Wikipedia's "Jump to content" is one), a covered or a disabled element is in the snapshot but
  cannot be clicked: the call waits for `browser.action-timeout-ms` and then says the element could
  not be used, without saying which of the reasons it is.
- **One page, one turn at a time.** A site that needs two windows (an opener and its popup, an
  OAuth login in a popup) does not work, and calls of different agents take turns on the page.

What these limits do and do not say about the policy. The limits above that are about what does
not work (streaming, WebSockets, TLS, proxies, prompts, one page) fail closed: a page that needs
them does not get them, and none of them lets a request past the guard. The first limit in this
section is the opposite kind: by default the policy is about where a page may _go_, and a page
that was allowed to load may _send_ what it holds to any public origin. And two things the page
can do without a request are held by the browser's own options rather than by the guard (WebRTC
and a service worker, above), which is why each has a test with a real counter. A change that
lifts a limit (streaming a response through, a proxy, HTTP/2) has to keep every address, redirect
hop and byte count under the guard, as the current design does.
