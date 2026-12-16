# Design

How this workspace works inside, why it is built this way, and how to extend it. Keep the README
to what it is for, its public API and an example; what goes deeper goes here, one topic per file,
each linked from the README.

## Why a gateway

A browser can be reached by anything the user visits, and the backend's token opens an agent that
runs commands in the user's workspace. So the page never holds the token: a small Node gateway
serves the built page and forwards a short list of API routes to the backend, adding the token on
its own side. The page reaches the gateway with a session cookie it earned by trading a one-time
code; the gateway reaches the backend with the token. What each part defends is
[the security model](security-model.md); this page is how the parts fit.

## The pipeline

`createRequestHandler` (`src/gateway/request-handler.helper.ts`) runs every request through three
stages, in this order and no other:

1. **The checks** (`checkRequest`): the target is a plain path, the Host is `127.0.0.1:<port>`, the
   method suits the class of the path, Sec-Fetch-Site and Origin say the page itself sent it. The
   answer is a class (`page`, `login`, `logout`, `api-read`, `api-write`) and whether it needs a
   session, or the one fixed 403.
2. **The session**, for a class that needs one: the cookie names a live session or the answer is
   the same fixed 403. The page and the code exchange need none.
3. **The route of the class**: the page from the fixed list of files; the exchange and the logout;
   or, for the API, `matchRoute` against the allow-list and then `forwardRequest`.

Nothing reaches the file list, a session or the backend before the first two stages have said yes,
and no stage learns more about a request than the one before it let through. The pipeline is the
only place that decides what runs next; the modules it calls do not call each other.

## Parts and what they own

- **`startGateway`** builds every part from its arguments (it reads no environment and no file but
  the page), starts the listener and returns `{ origin, bound, issueLaunchUrl, close }`. A bad
  backend URL, a missing page or a listen failure throws before anything listens. Every report of
  an unexpected error goes through one wrapper, so a callback that throws cannot end the process.
- **`GatewayServer`** owns what has a lifetime: the `node:http` server, the timer that sweeps
  sessions, and the shutdown. It listens on 127.0.0.1, port 0, drops every upgrade without an
  answer (Node drops a CONNECT itself), answers `Expect: 100-continue` only for a request that
  passed its checks, and takes its timeouts and header count from `limits`, which default to the
  backend's own values.
- **`SessionStore`** owns the code and the sessions; **`LiveStreams`** owns the event streams that
  are open and ends them when their session ends (logout, its absolute limit, the gateway closing).
  A stream counts as activity, so an open stream keeps its session from going idle.
- **`BackendTarget`** owns the token and the backend's address; **`forwardRequest`** owns one
  forwarded exchange from start to end, including its clocks and what happens when either side
  leaves.
- **`ROUTE_ACCESS`** owns which routes pass. It is typed over the protocol's route names.

State with a lifetime lives in those classes and nowhere at module level, so two gateways in one
process (a test starts several) share nothing.

## Time

Session lifetimes are durations, so the gateway reads a monotonic clock (`performance.now`) that a
changed system clock cannot move; a test passes its own `now`. The limits of a forwarded request
are `PROXY_LIMITS`, which a test can replace with small ones.

## Building the page

The gateway is Node code and the page is browser code; they share one TypeScript project (so
`tsconfig.json` has the DOM types, and the gateway sees them too) but nothing in `src/shell`
imports the gateway or the other way round. `npm run build -w @sheavly/web-ui` runs two builds:

1. `tsc -b tsconfig.build.json` compiles the gateway to `dist/` and leaves `src/shell` out. The
   repository's layout check requires this exact `build` script in every workspace that has a
   `tsconfig.build.json`, so it cannot also run Vite.
2. `vite build` runs next, through npm's `postbuild` hook, which npm runs after `build` whatever
   starts it (`npm run build`, or turbo running that script). It reads `vite.config.mjs` and
   `index.html` and writes the page into `dist/client`, the folder `startGateway` serves. Vite
   empties only that folder, so a rebuild leaves no stale hashed file for the gateway to count.

The hook is a workaround for the layout rule, not a style: do not move the Vite call into `build`.
Vite and its React plugin are development dependencies; the bundle carries `react` and
`react-dom`, so those are run-time dependencies and pass the licence check.

`src/shell/main.ts` has no file kind: it is the page's entry point, named by `index.html`, and is
listed in `eslint.config.js` like an app's other entry files. It has no JSX (one `createElement`
call), so it is a `.ts` file: a tool that imports every `.tsx` file of the workspace under plain
Node, as a launcher test does to check the JSX runtime, must not run the page. The other page
modules are a `component` (`.tsx`, which only draws) or one of the usual kinds.

## The page

`main.ts` imports `launch-capture.helper.ts` first, which takes the launch code out of the address
and holds it (a module that throws while it loads, later, cannot leave the code in the URL or the
history), then `zod-jitless.helper.ts`; it starts `loadServerStatus` once, before the first render,
and hands the promise to `App`. That function does everything that is not drawing:
`exchangeLaunchCode` takes the held code once and posts it, then the client in gateway mode asks
`getHealth`; a version longer than `MAX_VERSION_LENGTH` is the unreachable state. Every outcome of
the network is a `ServerStatus` (`loading`, `ready`, `link-used`, `no-session`, `unreachable`), so
the components only map a state to words. The browser's `location`, the held code and `fetch` are
passed in as a `ShellEnvironment`, which is how the tests give the page a fake code and a `fetch`
that records what it was asked, in order. A new thing the page shows is a new state and a component for it; a
new call goes through the same client, and the route it needs must be `forward` in `ROUTE_ACCESS`.

Page tests come in three sizes: the helpers and the components run against fakes (jsdom only for
the component test and the catalogue tests below, through their file docblock); `shell-gateway.test.ts` builds the real page and
runs the page's code against the real gateway and a fake backend, with a `fetch` that keeps cookies
and adds `Origin` and `Sec-Fetch-Site` as a browser does; and `bundle-build.test.ts` checks the
built files. What none of them can show is how a browser treats the files, which is the policy's
and the browser's to say.

## Dev mode

`GatewayOptions` takes a `PageSource`: the built page's `clientDir`, or a `devServer` URL, never
both, so dev mode is chosen by naming one at start. `startGateway` parses it once
(`parseDevServerUrl`) and puts the target in `HandlerParts`; nothing reads a request to decide
the mode. The pipeline does not change: the page route of `routeWithoutSession` calls
`forwardDevPage` instead of `handlePage`, and the server's `upgrade` event goes to
`createUpgradeHandler`, which without a dev server destroys the socket as it always did, and with
one runs `checkRequest({ upgrade: true })` (the `dev-socket` class), then a live session, then
`forwardDevSocket`. The socket is added to `LiveStreams`, which only needs something with `close`
and `destroy`, so ending a session ends it.

The dev policy is a second constant beside the production one, and `securityHeaders({ devServer:
true })` is called by the page proxy only. The guard tests of the page and of the socket are in
`src/dev-server/__tests__`, driven by a fake dev server that records every request and upgrade, so
"the dev server was never asked" is something a test says; `dev-mode-off.test.ts` pins what a
gateway without a dev server does. A new header Vite needs is an entry in `DEV_REQUEST_HEADERS` or
`DEV_RESPONSE_HEADERS`, reviewed like any other.

## Adding to it

- **A new API route** is a type error in `ROUTE_ACCESS` until it is classified `forward` or
  `withhold`. Forwarding it is a one-line, reviewed change: nothing else needs to know, since the
  matcher, the body rules and the size limit come from the route table, and the route-table test
  then drives it with a valid session and with every defect.
- **A new header the proxy passes** is an entry in `PASSED_RESPONSE_HEADERS`; the request headers
  are built in `upstreamHeaders` and a header is added there, never copied.
- **A new class of request** is a row in `ROUTE_RULES` and a case in the pipeline, with a test in
  `gateway-origin-check.test.ts` that sends it every defect.

## Tests

Tests start the real listener on a free port in front of a recording backend (`src/testing/`) and
send raw requests, so Node's own parsing is part of what is tested. `gateway-route-table.test.ts`
drives every route of the API; `no-token-leak.test.ts` records a whole session and scans every
byte for the token in nine forms; `gateway-smuggling.test.ts` writes requests node's client will
not; `gateway-streaming.test.ts` and `proxy-streaming.test.ts` hold the first bytes of a stream
and an upload against the other side still going.

## Testing the catalogue

A web catalogue is proved with the same conformance kit every other UI passes, run under jsdom with
`react-dom` and Testing Library. `mountDomWith({ catalogue, frame?, strict?, observe? })`
(`src/testing/dom-mount.fake.ts`) returns the `(fixture) => Mounted` that `runConformance`,
`runLiveConformance` and `runInteractionConformance` take: it draws a fixture's runtime under the
real `UiRuntimeProvider` and `Surface`, reads the page with `accessibleTextOf` (jsdom has no
`innerText`: it reads text nodes, minus `hidden` and `aria-hidden` content, and the ARIA label or
`alt` of an element with no text), and performs an interaction step with `user-event` on the
controls the page itself draws. The mount learns why a step sent nothing from `recordActions`, a
runtime that writes down the answer of every dispatch and confirm, and reads the fixed messages
back from the DOM, so a component that does not draw them fails.

The mount finds controls by hooks a component carries as `data-*` attributes (classes and `data-*`
only: no `style` attribute, ever): `data-component` (the component's id, on the element that
holds its controls and its alerts), `data-press` (the control a plain click presses, unless the
component is the button itself), `data-field` and `data-field-error` (a form's inputs and their
messages), `data-option` (a choice's inputs), `data-confirm`, `data-sort` and `data-page`. The
component's error is the first `role="alert"` inside it. A step that empties a radio has no
gesture and throws, and a click on a component with nothing to press (a `confirm`'s own id) goes
through the runtime, where it is refused as `confirm_required`.

Until the real components exist, `probeCatalogue(flaws?)` (`src/testing/probe-catalogue.fake.ts`)
is the catalogue the mount is proved with: the minimal React catalogue for what only reads, and
plain DOM controls for what a user acts on. `flaws` makes it fail the way an adapter may (a control
that ignores a gesture, a form that drops what is typed, components that draw no error), and
`dom-mount.fake.test.ts` shows each is named by the fixtures that use it. A catalogue's own test
file starts with `// @vitest-environment jsdom` and calls the suites with
`mountDomWith({ catalogue })`, with no override registered. `installResizeObserver()`
(`src/testing/resize.fake.ts`) is the `ResizeObserver` jsdom lacks, for a test that sets a
container's width.

A jsdom test imports workspace packages from source through the root `vitest.config.ts`, which sets
the `@sheavly/source` condition for client modules (`resolve.conditions`, which is what a test
under `// @vitest-environment jsdom` is resolved with) as well as for Node ones (`ssr`). The live
fixtures hand the runtime bytes made by Node's `TextEncoder`, and under jsdom the global
`Uint8Array` is the window's own, so the mount swaps in Node's for a live fixture and puts it back
on unmount.

## Lint rules that hold the source

The source of the whole app, the gateway and the page, is checked with four rules that
`@sheavly/eslint-config` provides and `eslint.config.js` spreads in as `webUiConfinement`:
`harness/no-web-html-injection` (no `innerHTML`, `dangerouslySetInnerHTML`, `document.write` and
the other ways to turn a string into markup), `harness/no-web-dynamic-code` (no `eval`,
`new Function`, string timers or a `script` element made by `createElement`),
`harness/no-web-storage` (no `localStorage`, `sessionStorage` or write to `document.cookie`) and
`harness/no-web-testing-import` (production code imports no `testing/` folder and no `.fake`
module). The page runs under a policy that would refuse the same things in the browser; the rules
refuse them at review time, so a violation is a lint error and not a blank page.

Only tests and fakes are exempt, and by what they are called (`__tests__/`, `*.test.*`,
`*.fake.*`), never by where they are: a jsdom test reads what the page drew, but a helper in
`src/testing/` that is not a fake is source, because production can import it. The rules are a
best-effort guard for the cheap and likely patterns: a name built at run time, `Reflect.get`, a
global object held in a variable and the constructor reached through a function are inherent gaps,
and the page's Content-Security-Policy (no `unsafe-eval`, no `unsafe-inline`, Trusted Types) is the
backstop that refuses what the rules miss. `vite.config.mjs`, `index.html` and a `public/` folder
are outside the rules; what guards the built `index.html` is `src/shell/__tests__/bundle-build.test.ts`,
which builds the page and refuses an inline script or style in it. The forms each rule sees, and the
list of what stays with review, are in the rules doc of the lint package.
`src/__tests__/lint-confinement.test.ts` lints each kind of source file, a helper of `testing/`
and each sink through the app's real config, and shows the tests and fakes are out of it.

Only `sheavly web` imports this package, and only through the entries its `exports` list; a lint
rule of the launcher keeps every other file of that app from importing it.
