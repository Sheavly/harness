# @sheavly/web-ui

The web UI: a loopback gateway that reaches the backend without exposing its token

A browser is reachable by attackers and the backend's token must never reach it, so the web UI
puts a small Node gateway between them: the browser holds at most a session cookie, and the
gateway alone holds the token. `startGateway` composes it: it listens on 127.0.0.1 and a port the
system picks, and every request runs the request checks, then the session, then its route (the
built page, the code exchange, or a forwarded route of the API).

```ts
// The backend's URL and token come from a server the caller has already verified; nothing is read
// from the environment. The error callback is told of any failure the gateway did not expect.
const gateway = await startGateway({
  backendUrl: 'http://127.0.0.1:4310',
  token,
  clientDir: 'apps/web-ui/dist/client',
  onUnexpectedError: (error) => report(error),
});

open(gateway.issueLaunchUrl()); // http://127.0.0.1:<port>/#code=<one-time code>
await gateway.close(); // stops listening, ends every stream, forgets every session
```

| Module                                               | What it does                                                                                                                                                                                                                 |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/gateway/start-gateway.helper.ts`                | `startGateway()`: the composition root; returns `{ origin, bound, issueLaunchUrl, close }`                                                                                                                                   |
| `src/gateway/client-dir.helper.ts`                   | `builtClientDir()`: where `npm run build` writes the built page, from source or from `dist`                                                                                                                                  |
| `src/gateway/gateway.service.ts`                     | `GatewayServer`: the listener, the sweep timer and the shutdown                                                                                                                                                              |
| `src/gateway/request-handler.helper.ts`              | `createRequestHandler()`: the pipeline, checks then session then route                                                                                                                                                       |
| `src/gateway/live-streams.service.ts`                | `LiveStreams`: the open event streams, ended with the session that opened them                                                                                                                                               |
| `src/gateway/gateway-limits.utils.ts`                | `resolveLimits()`: the limits given and the defaults, split into the proxy's and the listener's                                                                                                                              |
| `src/gateway/gateway.constants.ts`                   | The listen address and port, `DEFAULT_SERVER_LIMITS`, the sweep interval and the launch fragment key                                                                                                                         |
| `src/gateway/gateway.types.ts`                       | `GatewayOptions`, `Gateway`, `GatewayLimits`, `ServerLimits`, `BoundAddress`, `ReportOutcome` and `HandlerParts`                                                                                                             |
| `src/gateway/report-unexpected.helper.ts`            | `reportSafely()`: hands an error to the caller's callback and survives the callback throwing                                                                                                                                 |
| `src/http-headers/expect-continue.helper.ts`         | `acknowledgeExpect()`: sends `100 Continue`, only for a request that passed its checks                                                                                                                                       |
| `src/security-headers/security-headers.utils.ts`     | `securityHeaders()`: the Content-Security-Policy and the other security headers of every response                                                                                                                            |
| `src/security-headers/security-headers.constants.ts` | The policy's directives and the fixed headers, as literals a review reads one by one                                                                                                                                         |
| `src/request-checks/request-checks.utils.ts`         | `checkRequest()`: judges a request's target, Host, method, Sec-Fetch-Site and Origin before any route                                                                                                                        |
| `src/request-checks/request-checks.constants.ts`     | What each class of request (page, login, logout, API read, API write) demands of its headers                                                                                                                                 |
| `src/request-checks/request-checks.types.ts`         | `RouteClass`, `RouteRule`, `CheckedRequest` and `RequestCheck`: the classes of request and the checks' answer                                                                                                                |
| `src/http-headers/header-values.utils.ts`            | `headerValues()`: every value of one header from a request's raw header list, so a repeated one is seen                                                                                                                      |
| `src/http-headers/content-type.utils.ts`             | `isJsonContentType()`: whether a Content-Type names JSON, the one judgement for every JSON body                                                                                                                              |
| `src/http-headers/http-headers.constants.ts`         | `JSON_MEDIA_TYPE`: the one JSON type the gateway's own bodies have                                                                                                                                                           |
| `src/refusal/refusal.helper.ts`                      | `sendFixed()`: the fixed answers (403, 404, 408, 413, 500, 502, 504), each with the security headers                                                                                                                         |
| `src/refusal/refusal.constants.ts`                   | `FIXED_ANSWERS`: the status and the whole body of each fixed answer, and its fixed headers                                                                                                                                   |
| `src/refusal/refusal.types.ts`                       | `FixedAnswerName` and `FixedAnswer`: the kinds of fixed answer                                                                                                                                                               |
| `src/route-access/route-access.constants.ts`         | `ROUTE_ACCESS`: forward or withhold, for every route of the API (a new route is a type error)                                                                                                                                |
| `src/route-access/route-access.utils.ts`             | `matchRoute()`: matches a request to a forwarded route and rebuilds the backend path and query                                                                                                                               |
| `src/route-access/route-access.types.ts`             | `RouteAccess`, `ForwardedRoute` and `MatchedRoute`: what the matcher knows about a forwarded route                                                                                                                           |
| `src/proxy/backend-target.service.ts`                | `BackendTarget`: the backend's loopback address and the token, which shows itself to no one                                                                                                                                  |
| `src/proxy/backend-target.constants.ts`              | The hosts a backend may have, its scheme and the fixed message when it is refused                                                                                                                                            |
| `src/proxy/proxy.helper.ts`                          | `forwardRequest()`: the streaming reverse proxy, with the token added server-side                                                                                                                                            |
| `src/proxy/proxy-headers.utils.ts`                   | The header policy both ways, the body rules of a route and which backend statuses never pass                                                                                                                                 |
| `src/proxy/proxy.constants.ts`                       | The proxy's time limits, the response headers it passes, the download policy and the header limits                                                                                                                           |
| `src/proxy/proxy.types.ts`                           | `ProxyLimits` and `BodyFraming`: the proxy's limits and what a request says about its body                                                                                                                                   |
| `src/proxy/download-disposition.utils.ts`            | `downloadDisposition()`: a stored file's attachment disposition, with a plain name or a fixed one                                                                                                                            |
| `src/proxy/token-scanner.service.ts`                 | `TokenScanner`: stops a backend answer that carries the token, across chunks, in constant memory                                                                                                                             |
| `src/proxy/body-limiter.service.ts`                  | `BodyLimiter`: counts a request body as it streams and ends it at its limit or when it stalls                                                                                                                                |
| `src/static-files/static-files.helper.ts`            | `loadStaticManifest()`: reads the built page once, at start, into a fixed list of files                                                                                                                                      |
| `src/static-files/static-files.constants.ts`         | The page limits (files, depth, size), the servable names and types, and the not-built message                                                                                                                                |
| `src/static-files/static-files.types.ts`             | `StaticFile` and `StaticManifest`: the fixed list of page files                                                                                                                                                              |
| `src/static-files/static.routes.ts`                  | `handlePage()`: answers a page request from that list, or with the fixed 404                                                                                                                                                 |
| `src/errors/gateway.errors.ts`                       | `ClientNotBuiltError`, `BackendTargetError` and `GatewayStartError` (why it did not start), `BodyTooLargeError` and `BodyIdleError` (a request body past a limit), `TokenInResponseError` (an answer that carried the token) |
| `src/session/session.service.ts`                     | `SessionStore`: the one-time launch code, the sessions it opens, their expiry and logout                                                                                                                                     |
| `src/session/session.constants.ts`                   | The code, session and cookie limits and names, as literals a review reads one by one                                                                                                                                         |
| `src/session/session.types.ts`                       | `SessionStoreOptions`: the store's clock and source of random bytes                                                                                                                                                          |
| `src/session/session-cookie.utils.ts`                | `readSessionKey()`, `sessionCookie()`, `expiredSessionCookie()`: the strict cookie reader and writer                                                                                                                         |
| `src/session/exchange-body.validator.ts`             | `parseExchangeBody()`: the code in an exchange body, or nothing for any other shape                                                                                                                                          |
| `src/session/read-body.helper.ts`                    | `readLimitedBody()`: a request body as text, up to a limit, or nothing when it is larger or the browser left                                                                                                                 |
| `src/session/exchange.routes.ts`                     | `handleLogin()` and `handleLogout()`: the code exchange (`POST /session`) and the logout                                                                                                                                     |

The page is built apart from the gateway: `npm run build -w @sheavly/web-ui` compiles the gateway
with `tsc -b` and then, through the npm `postbuild` hook, bundles the page with Vite into
`dist/client`, the folder `startGateway` serves. Vite is a development dependency only; the
bundle is plain files and the gateway needs no Vite to serve it.

## Running it

Start a server (`sheavly serve`), build the page once (`npm run build -w @sheavly/web-ui`), then run
`sheavly web` (`--no-open` prints the link instead of opening a browser; `--dev-server <url>` serves
the page from Vite). The command finds and verifies the server, starts the gateway and opens
`http://127.0.0.1:<port>/#code=<one-time code>`. The code works once; a new tab with no session
says to run `sheavly web` again.

## What the page does

It reads the one-time code from the address fragment, removes it with `history.replaceState` in the
first module it loads, posts it to `/session`, and from then on reaches the backend only through
the gateway with the client's `gateway: true` mode: no token, no `Authorization` header, only the
session cookie. It has no router library, no state library and no web storage: where it is lives in
the address fragment (`#/` the list, `#/c/<id>` a running conversation, `#/s/<id>` a stored one),
so a reload or a second tab lands in the same place.

- **The list** shows the running and the stored conversations; a new one is one button.
- **A conversation** is read from its channels from the start (`attachChannels`) and followed, so
  every tab, and the terminal, see the same thing. Replies, tool calls, prompts, approvals, the
  task tree and usage are presented by the runtime's presenters (`src/conversation/`), merged with
  the views channel into one feed, and drawn through the same catalogue as an extension's views:
  the transcript (the one part that scrolls, following its end while you are at it), the status bar
  (usage), panels (the task tree and an extension's, beside the chat on a wide page and folded
  under it on a narrow one), notices, and **approvals docked above the prompt box**. No code names
  an extension: [a repository test](../../scripts/__tests__/view-extensions.test.mjs) holds that.
- **Prompts** are sent with Enter; one sent while a run goes on waits in the conversation's queue.
  Stop shows while a run goes on; Close asks once more.
- **A stored conversation** opens read-only (the server has no read of a stored history that does
  not bring it back), with one explicit Resume.
- **Streaming** changes only the view that changed: deltas are gathered for 50 ms and presented
  once; a row is drawn again only when its own view changes; the newest 192 transcript items are
  drawn and the rest counted.

Out of scope here: attachments in prompts, settings and setup screens.

| Page file                                    | What it does                                                                                    |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `index.html`                                 | The page: a root element and one external module script, no inline script or style              |
| `vite.config.mjs`                            | The production build: hashed files only, no source map, no preload polyfill                     |
| `src/shell/main.ts`                          | The page's entry point, with no JSX: starts `loadServerStatus()` once, then renders `App`       |
| `src/shell/launch-capture.helper.ts`         | The entry's first import: takes the code out of the address and holds it until the exchange     |
| `src/shell/app.component.tsx`                | `App`: the heading and the server's status, once it is known                                    |
| `src/shell/server-status-text.component.tsx` | `ServerStatusText`: the words for each state, drawn as React text nodes                         |
| `src/shell/load-server-status.helper.ts`     | `loadServerStatus()`: trades the launch code, then reads the version through the gateway client |
| `src/shell/exchange-code.helper.ts`          | `exchangeLaunchCode()`: takes the held code once and posts it to `/session`                     |
| `src/shell/launch-code.utils.ts`             | `readLaunchCode()`: the code in an address fragment, or nothing                                 |
| `src/shell/zod-jitless.helper.ts`            | Configures zod before any schema is built, so the page makes no function from a string          |
| `src/shell/shell.constants.ts`               | The gateway's paths, the fragment key and the words the page shows                              |
| `src/shell/shell.types.ts`                   | `ShellEnvironment`, `ServerStatus`, `ExchangeResult` and the components' props                  |
| `src/errors/shell.errors.ts`                 | `RootElementMissingError`: the page has no element to draw into                                 |
| `src/shell/__tests__/bundle-build.test.ts`   | Builds the page and checks it has no inline code and only files the gateway accepts             |
| `src/shell/__tests__/shell-gateway.test.ts`  | Runs the page's code against the built page, the real gateway and a fake backend                |

## Dev mode

To work on the page with hot updates, run the dev server (`npm run dev -w @sheavly/web-ui`, Vite
on 127.0.0.1:5173, loopback only) and start the gateway with it instead of the built page:

```ts
const gateway = await startGateway({
  backendUrl: 'http://127.0.0.1:4310',
  token,
  devServer: 'http://127.0.0.1:5173', // instead of `clientDir`
  onUnexpectedError: (error) => report(error),
});
```

Exactly one of `clientDir` and `devServer` is given, as its own property and as a string; the
gateway refuses to start with neither, both or anything else, and reads no inherited value. The
browser still talks only to the gateway. It proxies the page's module requests, and the
hot-update WebSocket, to the dev server, after the same checks and, for the socket, a session.
Only what an allow-list names reaches Vite (the page, its client, the page's own source folders,
its dependency cache and the one `/@fs/` URL of Vite's own `env.mjs`, worked out for the Vite that
is installed): any other `/@fs/` path, the editor launchers, the config and `?raw` do not, whatever
the session. The socket is limited per session, in idle time and in bytes. The page gets a relaxed
policy that production never serves. The first load after the launch address has no hot-update
socket, because Vite's client connects before the page has traded its code for a session: reload
once. A `?code=` in the query string is not a launch code: it is ignored and stays in the URL.
Dev mode has no global cap on hot-update sockets (the cap is per session, and a session needs a
one-time code), and a TypeScript error in the page's source is an unauthenticated 500 from Vite
that names absolute paths, in dev only and on loopback only. [Dev mode](docs/security-model.md#dev-mode)
says what it defends and what it does not.

| Dev mode file                                | What it does                                                                               |
| -------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `src/dev-server/dev-page.helper.ts`          | `forwardDevPage()`: streams a page or module request to the dev server and its answer back |
| `src/dev-server/dev-socket.helper.ts`        | `forwardDevSocket()`: pipes a checked hot-update socket to the dev server                  |
| `src/dev-server/dev-allow-list.constants.ts` | `DEV_ALLOW_LIST`: every path and query that is forwarded to the dev server                 |
| `src/dev-server/dev-allow-list.utils.ts`     | `devAllowEntry()`: the entry a request matches, or nothing, and Vite is not asked          |
| `src/dev-server/vite-env-path.helper.ts`     | `resolveViteEnvPath()`: the one `/@fs/` URL forwarded, Vite's own `env.mjs`                |
| `src/gateway/page-source.utils.ts`           | `readPageSource()`: exactly one own string of `clientDir` and `devServer`, or the error    |
| `src/dev-server/dev-server-target.utils.ts`  | `parseDevServerUrl()`: the dev server, when it is a loopback address with a port           |
| `src/dev-server/dev-server.constants.ts`     | The headers passed to and from the dev server, its time limits and the handshake shapes    |
| `src/dev-server/dev-server.types.ts`         | `DevServerTarget`, `DevAllowEntry` and `DevSocketLimits`                                   |

One workspace imports this one: the `sheavly` launcher, which runs it with `sheavly web`
([the command](../sheavly/docs/design.md#the-commands)). The package exports four entry files for
it and no others (the layout check holds that to the reviewed `LAUNCHER_ENTRIES`):
`@sheavly/web-ui/gateway/start-gateway.helper` (`startGateway`), `gateway/gateway.types` (its
options and the running gateway), `gateway/client-dir.helper` (`builtClientDir`) and
`dev-server/dev-server-target.utils` (`parseDevServerUrl`, so the launcher refuses a bad dev
server address before it looks for anything). The launcher finds the server and proves it first,
passes its URL and token as arguments, and opens the browser on `issueLaunchUrl()` without a
shell.

A web catalogue is proved under jsdom with the shared conformance suites
([Testing the catalogue](docs/design.md#testing-the-catalogue)); these test modules are what a
catalogue's own test file calls, and all of them are fakes, never imported by the page.

| Test module                                              | What it does                                                                                                                                                 |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/testing/dom-mount.fake.ts`                          | `mountDomWith()`: the `(fixture) => Mounted` of the three conformance suites, drawn with `react-dom`                                                         |
| `src/testing/dom-mount.types.ts`                         | `DomMountParams`, `ActionRecorder`, `ResizeStandIn`, `ProbeFlaws` and `ProbeGesture`                                                                         |
| `src/testing/dom-interact.fake.ts`                       | `domInteractions()`: performs a step with `user-event` on the page's own controls; through the runtime only a confirm gate and an empty radio selection      |
| `src/testing/recording-actions.fake.ts`                  | `recordActions()`: a runtime that writes down the answer of every dispatch and confirm                                                                       |
| `src/testing/accessible-text.fake.ts`                    | `accessibleTextOf()`: what a user reads of a DOM subtree, since jsdom has no `innerText`                                                                     |
| `src/testing/probe-catalogue.fake.ts`                    | `probeCatalogue()`: a catalogue of fakes, with flaws on request, that proves the mount before components                                                     |
| `src/testing/resize.fake.ts`                             | `installResizeObserver()`: the `ResizeObserver` jsdom lacks, driven by the test                                                                              |
| `src/testing/probe-render.fake.ts`                       | `rendered()`: draws a hook-using component as a runtime renderer, as the probe's entries need                                                                |
| `src/testing/unsafe-probe.fake.ts`                       | `unsafeRenderers()`: the probe's text and image drawn the unsafe ways a sweep must refuse                                                                    |
| `src/testing/probe-token.fake.ts`                        | `tokenOf()`: the `v-` token a catalogue derives for an id or a name, never from a view string                                                                |
| `src/testing/safe-dom.constants.ts`                      | The allow-lists of elements and attributes, their value rules, the schemes and hidden characters                                                             |
| `src/testing/safe-dom-values.fake.ts`                    | `valueProblem()`: why a value is refused (tokens, classes, roles, types, `autocomplete`, numbers)                                                            |
| `src/testing/safe-dom-references.fake.ts`                | `referenceProblems()`: ids unique and references resolved within each tree root; a `for` to a labelable                                                      |
| `src/testing/safe-dom.fake.ts`                           | `unsafeMarkupIn()`: every unsafe thing in a DOM, through shadow roots and templates, by name                                                                 |
| `src/testing/page-watch.fake.ts`                         | `watchPage()`: sweeps what a script adds or changes, even set and removed; records `attachShadow`                                                            |
| `src/testing/fixture-sweep.fake.ts`                      | `sweepFixtures()`: mounts every fixture of the three suites and the hostile views and sweeps each DOM                                                        |
| `src/testing/hostile-fixture.fake.ts`                    | The hostile views: markup in 14 components, answers full of markup, links that run code                                                                      |
| `src/testing/hostile-fixture.constants.ts`               | `HOSTILE_MARKUP`, its plain twin, and the names and component count of the hostile views                                                                     |
| `src/testing/__tests__/dom-mount.fake.test.ts`           | The three suites through the mount, and the mount failing by fixture name for a broken catalogue                                                             |
| `src/testing/__tests__/dom-interact.fake.test.ts`        | The empty radio selection goes through the runtime and the real Send; a checkbox group and a pick are clicked                                                |
| `src/testing/__tests__/safe-dom.fake.test.ts`            | Each element and attribute the allow-lists refuse fails by name, and each they allow passes                                                                  |
| `src/testing/__tests__/safe-dom-references.fake.test.ts` | Ids and references per tree root (shadow roots), and what a label may label                                                                                  |
| `src/testing/__tests__/page-watch.fake.test.ts`          | The observer judges a node alone: a label before its input is no false reference problem                                                                     |
| `src/testing/__tests__/safe-dom-values.fake.test.ts`     | The value rules: tokens, references, roles, types, `autocomplete`, `pattern`, links, flags                                                                   |
| `src/testing/__tests__/dom-safety.test.ts`               | The sweep over every fixture finds nothing, and fails in exactly the fixtures that draw unsafely                                                             |
| `src/testing/axe.fake.ts`                                | `axeFixtures()` and `axeViolationsIn()`: axe-core run over every fixture when drawn and after each step, and over a page                                     |
| `src/testing/axe.constants.ts`                           | The rules axe does not run on fixtures (`color-contrast`, `region`) and `AXE_ALLOWANCES`: no allowances today, a named, justified entry would go there       |
| `src/testing/__tests__/axe.test.ts`                      | No axe rule broken in any fixture, two views of one owner included, and none in the page `ConversationViews` makes inside a `main`; guards future allowances |
| `src/testing/draw-view.fake.ts`                          | `drawView()`: draws one view as the page does, in the attribution frame, for a component's own test                                                          |
| `src/testing/use-drawn-views.fake.ts`                    | `useDrawnViews()`: draws views for a test file and takes the latest down after each test                                                                     |
| `src/testing/use-acted-views.fake.ts`                    | `useActedViews()`: draws views a test acts on, with a scripted action port and real gestures                                                                 |
| `src/testing/controlled-image-loader.fake.ts`            | `controlledImageLoader()`: a loader a test answers, fails or never answers; `throwingImageLoader()`                                                          |
| `src/testing/image-bytes.fake.ts`                        | `bytesOfKind()`, `svgBytes()`, `htmlBytes()`: files that begin the way each kind does                                                                        |
| `src/testing/use-object-urls.fake.ts`                    | `useObjectUrls()`: the object URLs jsdom lacks, writing down each address made and revoked                                                                   |
| `src/testing/draw-live-view.fake.ts`                     | `drawLiveView()`: draws a view whose logs follow scripted nodes, as the page does                                                                            |
| `src/testing/stylesheet-palette.types.ts`                | `TonePair` and `SchemeColours`: a tone's text and tint, and the colours of one colour scheme                                                                 |
| `src/testing/stylesheet-palette.fake.ts`                 | `palettesOf()` and `contrastRatio()`: the tone colours the stylesheet sets, and WCAG contrast between two                                                    |

## The catalogue

The page draws a view with one component for each of the core components (spec §8, §13.4 and
§13.5), in `src/catalogue/`: `stack`, `section` (a disclosure when the view lets it fold),
`divider`, `list`, `text`, `code`, `kv`, `progress`, `link`, `log`, `button`, `form`, `choice`,
`confirm`, `table` and `image`, registered as `webCatalogue`, and the attribution frame every view is
drawn in. The page gives an `image` its bytes through an `ImageLoaderProvider` (`src/images/`), which
checks them (type, magic bytes, eight MiB, no SVG) before it makes the one `blob:` address a picture
has. Every word a view holds is a React text node, made safe by the protocol's own
`safeText`, so nothing is read as markup. There is no `style` attribute and no `style` prop: the
page's policy allows no inline style, so a look is a class (`sw-…`) or a `data-*` attribute set
from a short list of words (`data-tone`, `data-width`, `data-gap`), and one stylesheet gives
each a rule. An `id`, a `name` and a reference are tokens the catalogue derives (`v-…`), never a
string of a view.

| Module                                                   | What it does                                                                                                                                                                                                                                 |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/catalogue/web-catalogue.utils.ts`                   | `webCatalogue`: the 16 core components through `defineReactCatalogue`, as the terminal has its own                                                                                                                                           |
| `src/catalogue/catalogue.css`                            | The one stylesheet: tones in light, dark and forced colours, focus rings, gaps, widths                                                                                                                                                       |
| `src/catalogue/stack.component.tsx`                      | `Stack`: its children in order, `data-gap` apart                                                                                                                                                                                             |
| `src/catalogue/divider.component.tsx`                    | `Divider`: a thematic break                                                                                                                                                                                                                  |
| `src/catalogue/list.component.tsx`                       | `List`: an ordered or unordered list, one item for each component the runtime drew                                                                                                                                                           |
| `src/catalogue/text.component.tsx`                       | `Text`: a paragraph of inline text in its size and tone, a tone that means something in a word                                                                                                                                               |
| `src/catalogue/code.component.tsx`                       | `Code`: numbered lines in a focusable scroll block, highlights in a `mark`, at most 2,000                                                                                                                                                    |
| `src/catalogue/kv.component.tsx`                         | `Kv`: a description list of labels and values, labels above values on a narrow surface                                                                                                                                                       |
| `src/catalogue/progress.component.tsx`                   | `Progress`: the native bar and a status that says the percent and the state in words                                                                                                                                                         |
| `src/catalogue/link.component.tsx`                       | `Link`: its label and where it goes, which is always printed beside it                                                                                                                                                                       |
| `src/catalogue/link-target.component.tsx`                | `LinkTarget`: an anchor for an address that is safe to follow, text for the rest                                                                                                                                                             |
| `src/catalogue/link-target.utils.ts`                     | `linkDestinationOf()`: followed or only shown, and the address as the browser reads it                                                                                                                                                       |
| `src/catalogue/log.component.tsx`                        | `Log`: the lines it holds, or the lines of the node it is bound to                                                                                                                                                                           |
| `src/catalogue/bound-log.component.tsx`                  | `BoundLog`: follows a node's output through the runtime and draws its lines as safe runs                                                                                                                                                     |
| `src/catalogue/log-view.component.tsx`                   | `LogView`: the title, a scrollable block of lines and the status that says a failure                                                                                                                                                         |
| `src/catalogue/log-lines.utils.ts`                       | The lines of a log, inline or followed, through `sgrToRuns`, the newest 2,000                                                                                                                                                                |
| `src/catalogue/follow-bottom.helper.ts`                  | `useFollowBottom()`: keeps the end in view while the reader is at the end, never the focus                                                                                                                                                   |
| `src/catalogue/code-lines.utils.ts`                      | `codeLinesOf()`: the lines of a code block with numbers, highlights and the count left out                                                                                                                                                   |
| `src/catalogue/progress-value.utils.ts`                  | `fractionOf()`, `percentOf()` and `barValueOf()`: how far a progress is, in three forms                                                                                                                                                      |
| `src/catalogue/look.utils.ts`                            | `sizeOf()` and `wrapOf()`: the size and wrap to draw, one of the protocol's words                                                                                                                                                            |
| `src/catalogue/button.component.tsx`                     | `Button`: a native button that sends its action, disabled and busy while it is in flight                                                                                                                                                     |
| `src/catalogue/form.component.tsx`                       | `Form`: a native form of fields, checked by the runtime, with `preventDefault` on every handler                                                                                                                                              |
| `src/catalogue/form-field.component.tsx`                 | `FormField`: a label, a control, help and the fixed message beside it, joined by derived tokens                                                                                                                                              |
| `src/catalogue/field-control.component.tsx`              | `FieldControl`: the input, textarea, checkbox, select or checkboxes of one kind of field                                                                                                                                                     |
| `src/catalogue/option-control.component.tsx`             | `OptionControl`: one radio or checkbox with its label and description, in a named group                                                                                                                                                      |
| `src/catalogue/field-attributes.utils.ts`                | `textInputTypeOf()` and `numberBoundsOf()`: the input type and the plain bounds of a field                                                                                                                                                   |
| `src/catalogue/own-read.utils.ts`                        | `ownRead()`: an entry the record holds itself, never one the prototype has                                                                                                                                                                   |
| `src/catalogue/focus-first-invalid.helper.ts`            | `useFocusFirstInvalid()`: after a refused submit, the focus goes to the first refused field                                                                                                                                                  |
| `src/catalogue/choice.component.tsx`                     | `Choice`: radios, or checkboxes for several, and one Send button; the pick is kept by the runtime                                                                                                                                            |
| `src/catalogue/choice-hint.utils.ts`                     | `multipleHintOf()`: what a choice that takes several options asks, in plain words                                                                                                                                                            |
| `src/catalogue/confirm.component.tsx`                    | `Confirm`: a group with its title and message, the child it gates, a confirm and a cancel button                                                                                                                                             |
| `src/catalogue/table.component.tsx`                      | `Table`: the grid with sorting and paging when it has an id to send them under, inert without one                                                                                                                                            |
| `src/catalogue/table-grid.component.tsx`                 | `TableGrid`: a real table with a caption in a keyboard-scrollable region, its pager and its failure                                                                                                                                          |
| `src/catalogue/table-heading.component.tsx`              | `TableHeading`: a column heading, a sort button with `aria-sort` when the column sorts                                                                                                                                                       |
| `src/catalogue/table-row.component.tsx`                  | `TableRowView`: a row of cells in column order, the first a row heading, the row buttons last                                                                                                                                                |
| `src/catalogue/table-cell.component.tsx`                 | `TableCell`: a cell as formatted text, runs or the component the runtime drew                                                                                                                                                                |
| `src/catalogue/table-pager.component.tsx`                | `TablePager`: Previous and Next, disabled without an action, and the total in words                                                                                                                                                          |
| `src/catalogue/cell-format.utils.ts`                     | `formatCell()`: number, percent, bytes, duration and time through `Intl`, the value itself when unreadable                                                                                                                                   |
| `src/catalogue/table-sort.utils.ts`                      | `sortedRows()`: rows by a column, numbers as numbers, an empty cell last, equals in the view's order                                                                                                                                         |
| `src/catalogue/image.component.tsx`                      | `Image`: a figure of a checked blob, else its description in words and a line that says why not                                                                                                                                              |
| `src/images/images.types.ts`                             | `ImageLoader`, `LoadedFile`, `ImageState`, `ImageRefusal` and `CheckedImage`: the loader the app gives and what the page makes of it                                                                                                         |
| `src/images/images.constants.ts`                         | The four image types with their magic bytes, the eight MiB cap and the words of each refusal                                                                                                                                                 |
| `src/images/image-check.utils.ts`                        | `checkImage()`: media type, magic bytes and size, then a blob the page types itself; SVG is refused                                                                                                                                          |
| `src/images/image-loader.helper.ts`                      | `ImageLoaderProvider` and `useImageLoader()`: where the page gets the bytes of an image                                                                                                                                                      |
| `src/images/checked-image.helper.ts`                     | `useCheckedImage()`: loads, checks and makes the one `blob:` address, revoked when it is not wanted                                                                                                                                          |
| `src/catalogue/action-error.component.tsx`               | `ActionError`: what an action said when it failed, as an alert                                                                                                                                                                               |
| `src/catalogue/section.component.tsx`                    | `Section`: a titled region; a disclosure when it folds and has an id to keep its state under                                                                                                                                                 |
| `src/catalogue/section-shell.component.tsx`              | `SectionShell`: the heading, the buttons and the body every section shares                                                                                                                                                                   |
| `src/catalogue/collapsible-section.component.tsx`        | `CollapsibleSection`: the ARIA disclosure button, its state kept by the runtime                                                                                                                                                              |
| `src/catalogue/inline-runs.component.tsx`                | `InlineRuns`: inline text with its marks and tones, a tone also said in a word                                                                                                                                                               |
| `src/catalogue/view-frame.component.tsx`                 | `ViewFrame`: a group named by the owner, with the header that says whose a view is, built from the runtime's attribution                                                                                                                     |
| `src/catalogue/section-depth.helper.ts`                  | `SectionDepthProvider` and `useSectionDepth()`: how many sections hold the one being drawn                                                                                                                                                   |
| `src/catalogue/section-level.utils.ts`                   | `headingTagOf()`: the heading element of a section, from its level and its depth                                                                                                                                                             |
| `src/catalogue/slot-token.helper.ts`                     | `useSlotToken()`: a `v-` token for an id or a reference, unique and never from a view string                                                                                                                                                 |
| `src/catalogue/tone.utils.ts`                            | `toneOf()` and `toneWord()`: the tone to draw, and the word that says it                                                                                                                                                                     |
| `src/catalogue/catalogue.constants.ts`                   | The neutral tone, the words for tones, the heading levels and the token prefix                                                                                                                                                               |
| `src/catalogue/catalogue.types.ts`                       | The props of the frame, the inline text and the sections                                                                                                                                                                                     |
| `src/catalogue/__tests__/catalogue-conformance.test.ts`  | The three suites and the sweep with the real components in the frame, also in StrictMode                                                                                                                                                     |
| `src/catalogue/__tests__/catalogue-source.test.ts`       | Nothing in the catalogue, images, views or ports reaches the network or loads code of its own, mounts or hydrates a root, writes a style or makes an object URL elsewhere; one place makes a runtime; every component is registered or named |
| `src/catalogue/__tests__/content-components.test.ts`     | The list, text, code, kv and progress: elements, numbers, tones, words, caps, edge cases                                                                                                                                                     |
| `src/catalogue/__tests__/progress-value.utils.test.ts`   | How far a progress is, held to 0 to 1 or nothing, and a state that is one of the four words                                                                                                                                                  |
| `src/catalogue/__tests__/link-component.test.ts`         | The anchor, `rel`, `target`, the printed destination, a mailto, names and links in text                                                                                                                                                      |
| `src/catalogue/__tests__/link-target.utils.test.ts`      | What is followed and what only shown: schemes, users, queries, escapes and lookalike hosts                                                                                                                                                   |
| `src/catalogue/__tests__/log-component.test.ts`          | Inline and followed logs, the status, escapes removed, the tail, and the follow rules                                                                                                                                                        |
| `src/catalogue/__tests__/log-lines.utils.test.ts`        | The lines of a log through `sgrToRuns`, and only the newest 2,000 drawn                                                                                                                                                                      |
| `src/catalogue/__tests__/layout-components.test.ts`      | The frame, stack, divider and section: roles, heading levels, widths, keyboard, tokens                                                                                                                                                       |
| `src/catalogue/__tests__/catalogue-stylesheet.test.ts`   | What the stylesheet may hold, a rule for each tone, and 4.5:1 contrast in light and dark                                                                                                                                                     |
| `src/catalogue/__tests__/button-component.test.ts`       | The button: element, style, a click sends, Enter and Space, the fixed failure message                                                                                                                                                        |
| `src/catalogue/__tests__/form-component.test.ts`         | The form: fields, labels, tokens, typing, the focus after a refusal, Enter, cancel, messages                                                                                                                                                 |
| `src/catalogue/__tests__/choice-component.test.ts`       | The choice: radios and checkboxes, arrow keys, Space, Send, the limits and what is sent                                                                                                                                                      |
| `src/catalogue/__tests__/choice-hint.utils.test.ts`      | What a choice that takes several options says it asks                                                                                                                                                                                        |
| `src/catalogue/__tests__/confirm-component.test.ts`      | The confirm: group, tone words, the gated press refused, confirm, cancel, one alert                                                                                                                                                          |
| `src/catalogue/__tests__/table-component.test.ts`        | The table: markup, headings, sorting by keyboard, paging, row buttons, formats, inert without an id                                                                                                                                          |
| `src/catalogue/__tests__/cell-format.utils.test.ts`      | Each format with an explicit locale and zone, and a value a format cannot read shown as it is                                                                                                                                                |
| `src/catalogue/__tests__/table-sort.utils.test.ts`       | Numbers, digits in text, switches and runs, direction, empty cells last, stability                                                                                                                                                           |
| `src/catalogue/__tests__/image-component.test.ts`        | The image: each type, each refusal, a loader that fails or never answers, revoking, late answers, StrictMode                                                                                                                                 |
| `src/images/__tests__/image-check.utils.test.ts`         | What is accepted and refused by type, magic bytes and size, and the blob typed by the page                                                                                                                                                   |
| `src/catalogue/__tests__/field-attributes.utils.test.ts` | Plain bounds, the input type of a format, and a name read as an own entry only                                                                                                                                                               |
| `src/catalogue/__tests__/pending-components.test.ts`     | A component in flight is disabled and busy, and one that failed says so, with the hook mocked                                                                                                                                                |
| `src/catalogue/__tests__/tone.utils.test.ts`             | Any value that is not a tone is drawn neutral; a tone that means something is also a word                                                                                                                                                    |
| `src/catalogue/__tests__/section-level.utils.test.ts`    | The heading level of a section, from its level and how deep it sits                                                                                                                                                                          |

## Live media

The page announces the extended component `media` and the sources `frames`, with the four kinds of
input it takes (`pointer`, `wheel`, `key`, `text`), so an extension's live view (a browser page, a
camera) is drawn live and driven from the page. `webCatalogue` registers `media`, which is what
`capabilitiesOf` derives the announcement from, and the runtime then hands that component the
`media` component itself (valid, with its `aspect`, `poster` and `input`; at the root of a view or
in any stack, section or list), where it would have degraded it to a section for a UI that did not
announce it. Nothing else becomes a live view: no section, whatever its id.

- **Frames** come through the client's `followFrames` (`sourcePortOf().frames`, no reconnect: a lost
  stream says so and following again starts afresh). Each is checked again before a picture is made
  (`src/images/frame-check.utils.ts`): media type exactly PNG, JPEG or WebP, at most 2 MiB, the
  first bytes of that type, and the size its **own header** says, read from the PNG, JPEG or WebP
  header and at most 4096 by 4096. The picture is an `img` with a `blob:` address the page typed
  itself, never markup and never an SVG; the address is revoked when the next frame replaces it,
  when the stream goes and when the component unmounts. At most about 30 pictures a second are
  made (a frame that comes too soon waits, and a newer one replaces it), and the runtime holds one
  frame for each stream, so memory does not grow with the rate. The poster is the checked image of
  its attachment, drawn until the first frame; a refused frame, an ended stream and a lost one are
  said in the page's own words and never with a word of what the stream sent.
- **Size.** The picture scales to the room there is: as wide as its box, as tall as half the window
  at most (`--sw-media-max-height`), in the proportions of its aspect, so the box is exactly the
  picture and the fractions input is placed by are those of what the user sees. A panel folded
  under the chat that holds a live view may take 70% of the page instead of 35%.
- **A change of layout** (the window crossing 480 or 1024 px) makes a new runtime, which loses
  what it held (`ConversationViews`). The page keeps the newest frame of each stream (at most
  four, by extension and stream, for the conversation) and a live view draws it until the new
  runtime hears one, so the picture never blanks. The capture is not kept: only the user's own
  gesture on the new view can give the keyboard, so after the change the keyboard is released.
- **Input.** The picture is one button. Pointer down, up and move (moves coalesced by the
  runtime), the wheel (in pixels, and the page does not scroll under a view that took it) and a
  paste (as text) go to the view's declared action, as the extension that owns the view, placed as
  fractions of the picture. A pointer that leaves with a button held lets it go at the edge.
- **Capture.** The keyboard is captured only by the user's own click or Enter on the picture
  (`isTrusted`: no script and no extension can). While it is, a bar fixed across the top of the
  window says so and names the extension that gets the typing. The component renders it into the
  body (`createPortal`), so it is in view at any window size and scroll position, and no panel,
  clipped box or stacking context of the view can hide it or sit over it; what a view draws is the
  page's own elements with no class or style of its own, so nothing a view holds can imitate it
  (`media-indicator.test.ts`, `media-layout-css.test.ts`). A capture-phase listener on the
  window, the first place a key passes (the one file allowed a page-wide key listener,
  `src/catalogue/captured-keys.helper.ts`, held by the lint rule `harness/no-web-document-keys`,
  which also keeps every other such listener out of the source, so none is registered before it),
  sends every key to the runtime and stops it there, so the page's own shortcuts (the prompt's
  Enter, the approvals) are suspended exactly while captured and hear nothing typed into the view.
  The auto-repeat of a key that was already down when the capture began (the Enter that began it,
  still held) is dropped, and a repeated Enter on the released picture is stopped before the
  browser clicks for it, so a held Enter cannot capture again after Escape: only a fresh press
  does. Escape releases always (also in the middle of an input method's composition, which has no
  place in a picture) and is never forwarded; so do a blur of the picture, of the window or of
  the tab, and a page that goes away. Each of them first sends the key up of every key still
  held, which the runtime still delivers after the release, so the view is not left with a
  modifier stuck down (unmounting, or a session the runtime has already ended because the view
  changed under the user, cannot send them: the runtime takes no key then). An approval that
  arrives while captured turns the indicator into an alert that says so
  (`ApprovalsWaitingContext`).
- **Refused frames.** A PNG with an `acTL`, `fcTL` or `fdAT` chunk and a WebP with the animation
  flag or an `ANIM` or `ANMF` chunk are not drawn (`frame-animation.utils.ts`): a frame is one
  still picture, and an image that moves by itself is not one a user can stop.
- **Not done:** an input method editor (the picture is no text field, so a composition has no
  place; paste and typed keys work), a stream that comes back after it was lost (`followFrames`
  does not reconnect), and a key repeat that carries its own notion to the extension (the wire has
  none: a held key the capture saw go down repeats as a key down).

| Module                                          | What it does                                                                                                        |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `src/catalogue/media.component.tsx`             | `Media`: the registered `media` component, read once against the protocol's schema, live or still                   |
| `src/catalogue/live-media.component.tsx`        | `LiveMedia`: the picture as one button, its status line, the capture indicator and the input                        |
| `src/catalogue/media-picture.component.tsx`     | `MediaPicture`: the live frame, else the poster, else a box of the nearest proportions                              |
| `src/catalogue/media-still.component.tsx`       | `MediaStill`: a media component that cannot be live, drawn as a UI without media draws it                           |
| `src/catalogue/capture-indicator.component.tsx` | `CaptureIndicator`: whether the keyboard is captured, who gets it, and an approval that waits                       |
| `src/catalogue/use-media-stage.helper.ts`       | `useMediaStage()`: pointer, wheel and paste as the wire's events                                                    |
| `src/catalogue/captured-keys.helper.ts`         | `useCapturedKeys()`: the one page-wide key listener, only while captured, and the release that lets go of held keys |
| `src/catalogue/capture-release.helper.ts`       | `useReleaseWhenAway()`: releases on a window blur, a hidden tab and a page that goes                                |
| `src/catalogue/approvals-waiting.helper.ts`     | `ApprovalsWaitingContext`: how many approvals wait, set by the layout, read by a captured view                      |
| `src/catalogue/kept-frames.helper.ts`           | `KeptFramesContext`, `useKeptFrame()`: the newest frame of each stream, kept across a change of layout              |
| `src/catalogue/media-input.utils.ts`            | `pointerInputOf()`, `wheelInputOf()` and `keyInputOf()`: a browser event as the wire's input                        |
| `src/catalogue/media-status.utils.ts`           | `mediaStatusOf()`: the one line that says where a live view stands                                                  |
| `src/images/checked-frame.helper.ts`            | `useCheckedFrame()`: checks a frame, makes its one `blob:` address at a bounded rate, revokes it                    |
| `src/images/frame-check.utils.ts`               | `checkFrame()`: type, size, first bytes and the size the header says                                                |
| `src/images/frame-dimensions.utils.ts`          | `pictureSizeOf()`: the size a PNG, JPEG or WebP header says                                                         |
| `src/testing/draw-media.fake.ts`                | `drawMedia()`: the page's catalogue over a runtime with a scripted frames port and action port                      |
| `src/testing/frame-bytes.fake.ts`               | `pngOfSize()`, `jpegOfSize()` and `webpOfSize()`: the beginning of a picture whose header says a size               |
| `src/catalogue/__tests__/media-frames.test.ts`  | Frames drawn, replaced and revoked, bounded, refused, the poster, an ended or lost stream                           |
| `src/catalogue/__tests__/media-capture.test.ts` | Capture by the user's click only, keys kept from the page, Escape, releases, an approval, pointer, paste            |
| `src/views/__tests__/media-extension.test.ts`   | A test extension streams frames through the gateway and takes the batches through its declared action               |

## The ports

What the runtime asks of the page it is wired to, made from the page's client. They call the
client and never `fetch`: the client does the fetching, and the gateway adds the token.

| File                                                   | What it does                                                                                                                               |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/ports/ports.types.ts`                             | `WebClient`: the client a port is made from                                                                                                |
| `src/ports/ports.constants.ts`                         | `OUTPUT_KINDS`: the kinds of node that have output to follow                                                                               |
| `src/ports/view-feed.helper.ts`                        | `viewFeedOf()`: one views watch for every runtime of a conversation, a failure told once, a refusal of the channel quiet                   |
| `src/ports/source-port.helper.ts`                      | `sourcePortOf()`: a command's output and an extension node's entries, followed from their tail through the node's channel                  |
| `src/ports/action-port.helper.ts`                      | `actionPortOf()`: an extension's action with the invocation the runtime built, and the closed harness table; a failure is the client's own |
| `src/ports/harness-call.helper.ts`                     | `harnessCall()`: answer-approval, cancel-node, message-node and stop as the client's typed calls, a new action a type error                |
| `src/ports/attachment-loader.helper.ts`                | `attachmentLoaderOf()`: the image loader over the client's download: the bytes and the media type the server said, nothing checked         |
| `src/testing/hanging-client.fake.ts`                   | `hangingClient()`: the real client over a `fetch` that never answers and rejects when its signal aborts                                    |
| `src/testing/scripted-channels.fake.ts`                | `scriptedChannels()`: the real client over a fake server whose streams the test writes frame by frame                                      |
| `src/testing/scripted-views.fake.ts`                   | `scriptedViews()`: a views channel a test puts, patches and removes views on, with snapshots for a later connection                        |
| `src/testing/raw-stream-client.fake.ts`                | `rawStreamClient()`: the real client over a stream of exactly the text a hostile server sends                                              |
| `src/testing/gateway-client.fake.ts`                   | `gatewayClientOf()`: the page's client over the real HTTP of a started gateway, with the session cookie                                    |
| `src/ports/__tests__/view-feed.helper.test.ts`         | The feed fills, shares, leaves, fails once, stays quiet and ends for a server with no views channel                                        |
| `src/ports/__tests__/view-feed-hostile.test.ts`        | A frame that is not JSON or not of a shape reaches no runtime and ends the feed                                                            |
| `src/ports/__tests__/source-port.helper.test.ts`       | Output as bytes from the tail, no stream for a node with no output, entries by type, abort, refusal, a failed channel                      |
| `src/ports/__tests__/action-port.helper.test.ts`       | Each action reaches its route, a refusal is the client's own error, a name the client refuses sends nothing, an abort lets go              |
| `src/ports/__tests__/attachment-loader.helper.test.ts` | The bytes and the type said, nothing checked, a refusal rejects, a reference that is no UUID sends nothing, an abort lets go               |
| `src/ports/__tests__/ports-actions-gateway.test.ts`    | Every route the ports use is forwarded; the download's forced headers and its body read through the gateway                                |
| `src/ports/__tests__/ports-gateway.test.ts`            | The ports through the real gateway: the session cookie in, the token only on the gateway's side                                            |

## ConversationViews

`ConversationViews({ client, id })` draws the views of one conversation into a box that fits its
container. The page does not mount it yet (the conversation shell is another issue): whoever builds
that shell mounts it with `createRoot`, and never hydrates it. It draws the 16 core components
(`webCatalogue`), follows the views, live logs, actions and images through the page's client, and
fits the box it is in: `narrow` below 480 px, `wide` from 1024 px. A change of that class makes a
new runtime, so what was typed into a form and which sections are open is lost at the boundary.
The [design](docs/design.md) says what each port does with an error, what the image loader
promises, what the sweep and axe can and cannot see, how to check it in a real browser and the
known limits: extended components but `media` arrive degraded, numbers follow the browser's locale, nothing is
hydrated, and only Chrome has been tried.

| File                                                     | What it does                                                                                                                    |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `src/views/conversation-views.component.tsx`             | `ConversationViews`: the provider, the transcript surface and the image loader, in a box the browser measures                   |
| `src/views/create-web-runtime.helper.ts`                 | `createWebRuntime()`: the one place that makes a runtime, with the page's capabilities, actions and sources                     |
| `src/views/web-capabilities.utils.ts`                    | `webCapabilities()`: what the page announces, derived from the catalogue and the surfaces it draws                              |
| `src/views/views.constants.ts`                           | The announced surfaces (none), the 480 and 1024 px thresholds and the words for lost views                                      |
| `src/views/views.types.ts`                               | `ConversationViewsProps`: the client and the conversation                                                                       |
| `src/views/width-class.utils.ts`                         | `widthClassOf()`: `narrow` below 480 px, `wide` from 1024 px, else `medium`                                                     |
| `src/views/use-width-class.helper.ts`                    | `useWidthClass()`: a `ResizeObserver` on the box; no class until it is measured                                                 |
| `src/views/use-fitted-runtime.helper.ts`                 | `useFittedRuntime()`: a new runtime for a new class, drawn once filled, the old one closed after                                |
| `src/views/use-views-feed.helper.ts`                     | `useViewsFeed()`: the conversation's one shared feed, and whether it was lost                                                   |
| `src/views/use-conversation-key.helper.ts`               | `useConversationKey()`: a key that changes with the id or the client, so another conversation starts over                       |
| `src/testing/use-conversation-page.fake.ts`              | `useConversationPage()`: `ConversationViews` over a fake backend in StrictMode, resized by the test                             |
| `src/testing/every-component-view.fake.ts`               | `everyComponentRoot()`: one view that holds all 16 core components and a log bound to a node                                    |
| `src/views/__tests__/conversation-views.test.ts`         | Nothing drawn before the box is measured, the class and the swap, one watch, what is lost, unmount                              |
| `src/views/__tests__/conversation-views-actions.test.ts` | The view of every component: nothing unsafe, a button and a form through the client, fixed words                                |
| `src/views/__tests__/conversation-views-switch.test.ts`  | A changed id or client draws and fetches nothing of the old conversation, aborts its watch, and unmount closes both             |
| `src/views/__tests__/conversation-views-harness.test.ts` | A harness view: a bare danger button sends nothing, the confirm's own confirm button sends exactly one call to the node named   |
| `src/views/__tests__/width-class.utils.test.ts`          | The thresholds, edge by edge                                                                                                    |
| `src/views/__tests__/web-capabilities.test.ts`           | What the page announces is what the catalogue and the surfaces derive, none extended, and it follows both                       |
| `src/__tests__/lint-confinement.test.ts`                 | The four web lint rules hold the gateway, the page, the catalogue, the images, the views and the ports; tests and fakes are out |

## Docs

- [Design](docs/design.md): how it works, and how to extend it.
- [Security model](docs/security-model.md): what the gateway defends and how, module by module.
