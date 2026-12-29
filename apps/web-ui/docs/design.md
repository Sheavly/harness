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
component's error is the first `role="alert"` inside it.

The mount does two things as a user could not, both through the runtime and each only where no
gesture exists. A click on a component with nothing to press (a `confirm`'s own id) is dispatched to
the runtime, where it is refused as `confirm_required`. And a `choose` of NOTHING in a group of
radios (every control in the group is a radio) writes an empty selection to the runtime's local state
(`local().select`, the write a reset or a patch makes in the page) and then presses the component's
real `Send` button, so the refusal (`invalid`), `select at least 1` and everything the user sees
still come from the component. Why: a single choice has a least of one, so a user never puts a pick
down, and the kit's `choose size []` is an artefact; the runtime forgets a pick after a send that went
through, and keeps it after one the extension refused, which is when the stand-in is used. A checkbox
group, and every selection with something in it, is clicked, and a catalogue that ignores a click
still fails by fixture name. Everything else the clicks cannot do throws: two radios of a group
picked together, and a radio left picked that the step does not want.

Until the real components exist, `probeCatalogue(flaws?)` (`src/testing/probe-catalogue.fake.ts`)
is the catalogue the mount is proved with: the minimal React catalogue for what only reads, and
plain DOM controls for what a user acts on. `flaws` makes it fail the way an adapter may (a control
that ignores a gesture, a form that drops what is typed, components that draw no error), and
`dom-mount.fake.test.ts` shows each is named by the fixtures that use it. A catalogue's own test
file starts with `// @vitest-environment jsdom` and calls the suites with
`mountDomWith({ catalogue })`, with no override registered. `installResizeObserver()`
(`src/testing/resize.fake.ts`) is the `ResizeObserver` jsdom lacks, for a test that sets a
container's width.

`sweepFixtures({ mount, fixtures? })` (`src/testing/fixture-sweep.fake.ts`) is the executable guard
for "no HTML, style or code comes from view content". It mounts every fixture of the three suites
and three hostile views (`hostile-fixture.fake.ts`: markup in the text, label or title of 14 of
the 16 components, answers full of markup, and links that run code), and looks at the whole
document (`html`, so the head and the body, whatever a portal put there) once drawn and after each
step of an interaction fixture, once the timers and microtasks it started have run. A
`MutationObserver` for the life of each fixture sweeps every node and attribute a script adds or
changes, even one gone a moment later, and `Element.prototype.attachShadow` is recorded for the
sweep: a closed shadow root cannot be read, so any call fails, and an open one is walked.
Anything a fixture leaves in the head or the body after it is unmounted is named and taken away.

`unsafeMarkupIn()` (`src/testing/safe-dom.fake.ts`) judges by two allow-lists
(`src/testing/safe-dom.constants.ts`), so what it does not know fails by name. The elements are
`ALLOWED_ELEMENTS`: the page's structure, containers and headings, tables, `pre` and `code`,
`progress`, the anchor and the image, the controls of a form, choice and confirm, and the inline
marks of a text; `bdi` (the attribution label) and `mark` (a highlighted code line) are the two the
plan's components add to the usual set. A `math`, `template`, `noscript`, `dialog`, media, `canvas`,
`portal`, `slot`, `iframe` or any custom element, and any element outside the HTML namespace (SVG,
MathML), is refused. The attributes are `ALLOWED_ATTRIBUTES` (`id`, `class`, `role`, `title`, `alt`,
`lang`, `dir`, `href` on an anchor, `src` on an image, `rel`, `target`, `type`, `name`, `value`,
the form-control ones, the table ones, `open`, `hidden`, `tabindex`, `novalidate` and `decoding`)
plus `aria-*` and `data-*`. `width`, `height` and `pattern` are not there: sizes are classes
(`data-size`), and a browser compiles `pattern` as a regular expression, so a view's `(a+)+$` would
hang the page (the catalogue validates in JavaScript, as the runtime does). Every other one is
refused by name (`xlink:href`, `poster`, `srcset`, `style`, `srcdoc`, `action`,
`contenteditable`...), and an `on*` in any case is an inline handler.

Each allowed attribute also has a VALUE rule (`src/testing/safe-dom-values.fake.ts`, the values in
`safe-dom.constants.ts`): `id`, `name` and `for` match `^v-[a-z0-9][a-z0-9-]{0,63}$`, as does every
word of `headers` and of the ARIA references (`aria-labelledby`, `-describedby`, `-controls`,
`-owns`, `-activedescendant`, `-flowto`, `-details`, `-errormessage`); ids are unique in the
document or shadow root (an id belongs to its own tree root, so the same id in two shadow roots is
legal) and every reference resolves to an id in its own root, a `for` to something a label can
label (`input` that is not hidden, `select`, `textarea`, `button`, `progress`, `output`); a `class` word matches `^sw-[a-z0-9-]+$`;
`role` is one of `alert`, `status` (on `p`, `div`, `span`), `group`, `region` (on `div`), `button`
(on `button`) and `link` (on `a`), and nothing else; `dir` is `ltr`, `rtl` or `auto`; `lang`
matches `^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})*$`; an input is `text`, `number`, `email`, `url`,
`checkbox` or `radio`, a button `button` or `submit`; `autocomplete` is `off` only; `target` is
`_blank` on an anchor and `rel` holds only `noopener`, `noreferrer` and `nofollow`; `tabindex` is
-1, or 0 on what is focusable or scrolls; `maxlength`, `minlength`, `colspan` and `rowspan` are
digits, `min`, `max`, `step` and a progress `value` are numbers, `hidden`, `open` and the other
flags are empty or their own name, and `scope`, `inputmode` and `decoding` come from short lists.
`title`, `alt`, `placeholder`, `value`, `data-*` and the other `aria-*` are free text, checked for
hidden characters like everything else. An empty value says nothing, since React writes one first.

The rule for a catalogue (PR 3 builds on it): never put a view string in an `id`, a `name`, a
`for` or a `class`. A view's `id="location"` or `name="cookie"` would clobber `document.location`
or `document.cookie`; derive a token from a counter or a hash of the slot (the probe's
`tokenOf()`, `src/testing/probe-token.fake.ts`), and use fixed `sw-` classes. Every form handler
calls `preventDefault`: a form with no `action` that is submitted natively (Enter in a text field)
navigates to the page's own address with what was typed in it, so the mount records every
`submit` event, a step that leaves one unprevented fails, and a `submit` step presses Enter in a
text field when the form has one.

Free text, and what the sweep cannot see (rules for the components of PRs 2 and 3). `aria-label`,
`title`, `alt`, `placeholder` and `value` are FREE TEXT to the sweep, which checks them for hidden
characters only. A catalogue derives each from the view's own fields and never invents text for
one: an `aria-label="Delete all"` on a button that says Cancel is spoofing, and a `title` that
carries a URL is phishing, neither of which a sweep can tell from an honest label. A script that
writes `el.onclick = fn` or sets `contentEditable` as a property leaves no attribute under jsdom, so
the sweep cannot see it; the guards are the web-ui lint rules (`harness/no-web-html-injection` and
the others in `webUiConfinement`) and React, which attaches handlers with `addEventListener`.
The mount's submit rule is a proxy for what a real browser does with a native submission, not the
thing itself. The observer judges a node it sees alone: ids, references and a link's visible
destination depend on other nodes (a label and its input may be added in separate commits), so
those are judged by the look at the whole document at each step.

Links: an anchor goes to http, https or mailto, with no user in its address (`https://good.test@evil.test`),
with `rel="noopener noreferrer"`, and shows its destination as a whole word of the text of its
parent (delimited by space, brackets or the ends): the URL as the browser reads it (host in any
case, path as written, an `xn--` host as punycode), or the mailto address. `good.test.evil.example`
is not `good.test`, and a link that shows nothing of where it goes fails. An image's `src` must be
a `blob:` URL, a `javascript:`, `data:` or `vbscript:` URL is refused in any attribute that holds
one (read as a browser reads a scheme), and a control, bidi or zero-width character is refused in
any text and in any attribute value, including one a script set and removed in the same turn.

The sweep also refuses an adopted stylesheet on the document or a shadow root (a constructable
one restyles the page with no element and no `style` attribute; the CSP allows it). It cannot spy
on `CSSStyleSheet` construction under jsdom, so that check is the guard.

What the sweep cannot see: CSS (styling is by classes, which is the catalogue's job, and the page's
policy checks the stylesheet), and what a browser does with a document (the real-browser check). A
catalogue's test file calls it with the same `mountDomWith({ catalogue })`, and an empty answer for
every fixture is the pass; an empty list of fixtures is an error. `probeCatalogue({ unsafe })` draws
what the sweep exists to refuse (39 ways: HTML, a style, a handler, a bad link, `srcdoc`, any
element or attribute, hidden characters, shadow roots, an element in the head or left in the body,
one injected by a timer, a microtask or an observer, a `data:` or foreign image, a form `action`,
an id, name or class from a view string, a duplicate id, a dangling reference, a password or
hidden input, credential autocomplete, a `pattern`, a spoofed role, direction or language, a
`tabindex` of 0, `target=_self`, a lookalike or userinfo link, an attribute or bidi text set and
removed in one turn, and an adopted stylesheet; `nativeSubmit` makes a form skip
`preventDefault`), and `dom-safety.test.ts` shows that the sweep fails for each in exactly the fixtures that
draw the component, found by running the sweep with a catalogue that writes them down. The anchor
rules are written before a link component exists and are tested on DOM built for the purpose.

A jsdom test imports workspace packages from source through the root `vitest.config.ts`, which sets
the `@sheavly/source` condition for client modules (`resolve.conditions`, which is what a test
under `// @vitest-environment jsdom` is resolved with) as well as for Node ones (`ssr`). The live
fixtures hand the runtime bytes made by Node's `TextEncoder`, and under jsdom the global
`Uint8Array` is the window's own, so the mount swaps in Node's for a live fixture and puts it back
on unmount.

## The catalogue and what draws it

`webCatalogue` (`src/catalogue/web-catalogue.utils.ts`) is `defineReactCatalogue` over the 16 core
components of the spec: stack, section, divider, text, code, list, table, kv, progress, link, image,
log, button, form, choice and confirm. A core component left out does not compile. The catalogue
holds no extended component, so `webCapabilities()` announces `components: []`: a writer's extended
component reaches the page already degraded to core ones by the runtime (its fallback, its alt
text, or a marker). The optional surfaces announced are none (`WEB_ANNOUNCED_SURFACES`), so a view
meant for the status line, a panel or a notification is placed on the transcript and nothing is
lost. `ViewFrame` is the frame the page gives every view: it names whose the view is from the
runtime's attribution, never from the view. It is a `div` with `role="group"` named by the owner,
not a landmark, so two views of one extension are two groups of one name and not two identical
regions; its header is a `div` too, since a `header` outside a section is a banner landmark.

Every component draws text as React text, with classes and `data-*` attributes only, and the one
stylesheet (`catalogue.css`) is a file the policy allows. Nothing in the catalogue calls `fetch`:
an image asks the loader it was given, an action goes through the runtime's port, and a log follows
the runtime's source port.

## The ports

The runtime never imports the client, so the page gives it three ports made from the page's client
(`createClient({ gateway: true })`). Each calls the client and never `fetch`: the client does the
fetching, and the gateway holds the token. Every route they use is `forward` in `ROUTE_ACCESS`
(`ports-actions-gateway.test.ts` checks it by calling them through the real gateway).

| Port                                               | What it does                                                                                                                                             | What it does with an error                                                                                                                                                                                                                            |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `viewFeedOf({ client, id, onFailure })`            | One views watch shared by every runtime of a conversation; a later runtime asks for the snapshot                                                         | A watch that cannot start or ends (a closed conversation, a lost stream, a frame the client's schema refuses) is told to `onFailure` once and the feed stays empty and quiet; `not_found` (no views channel) is quiet and no failure; leaving is none |
| `sourcePortOf({ client, id })`                     | A command's or service's output as bytes from its tail, an extension node's entries by type                                                              | A refusal, a failed channel or a lost stream throws, which the runtime shows as a failed log; an abort ends it quietly                                                                                                                                |
| `actionPortOf({ client, id })` and `harnessCall()` | An extension action as the invocation the runtime built; the closed table (answer-approval, cancel-node, message-node, stop) as the client's typed calls | The client's own error passes on unchanged: the runtime reads its status (a 400 for the field names, a 404, anything else) and draws only its fixed messages, never the server's text                                                                 |
| `attachmentLoaderOf({ client, id })`               | The `ImageLoader`: an attachment's bytes and the media type the server said                                                                              | A rejection: the image says only that it could not be loaded                                                                                                                                                                                          |

A frame that is not JSON, or of a known type that does not parse, throws inside the client's stream
(a frame of a type this version does not know is skipped): the connection counts as a failed
attempt and is retried, so nothing hostile reaches a runtime.

**When the feed ends.** Any refusal of the watch ends the feed: a lost session (401 or 403), a 503, a
closed conversation, a stream the client gave up reconnecting and a channel that ended `completed`
(a server ends it so when the conversation closes with the channel whole). `ConversationViews` then
keeps the views it has and says in one fixed line that they are no longer being updated, never the
reason. There is no retry: the feed stays ended until the component is mounted again, and a later
runtime of the same mount starts no new watch. A server with no views channel (404 `not_found`) is
different: the feed is empty and quiet, with no line, and does not ask again.

**What gates an action.** `cancel-node` and `answer-approval` are not gated by their names. The
runtime's rule gates them: a button with style `danger` outside a `confirm` is refused as
`confirm_required` and nothing is sent, and the button a `confirm` holds is inert until the
confirm's own button is pressed, which sends exactly one call. A harness-owned view is stamped by
the server, never by the view: a view cannot name its owner, and the harness's closed table is the
only thing a harness view reaches (`conversation-views-harness.test.ts` runs this through the
page and the client). The page shows no text for a refusal of that kind.

## The width class and the runtime swap

`ConversationViews` measures its own box with a `ResizeObserver` and draws nothing until it has a
size. The class is `narrow` below 480 px, `wide` from 1024 px and `medium` between. A runtime has
one width class for life, so a new class makes a new runtime (`useFittedRuntime`): it subscribes to
the shared feed, which asks the running watch for the snapshot again, and replaces the one on the
page only once it holds views, so the page is never blank at a boundary. The old runtime is closed
after the page has drawn the new one. **What the old runtime kept locally is lost at the boundary**:
the values typed into a form and which sections are open. Resizing within a class changes nothing.
A change of the runtime to take a width change would be a change to `ui-runtime`.

That keep-the-old-one rule is for a width change of the SAME conversation only. A changed `id` or
`client` is handled by the component itself, which starts over (`useConversationKey` keys the part
that holds the runtime): the old runtime is closed and its watch aborted, nothing of the old
conversation stays drawn or is fetched, and the new one draws nothing until it holds views. A new
client with the same id starts over too, since it may be another session or server.

## The image loader's contract

`ImageLoader = ({ attachment, signal }) => Promise<{ bytes, mediaType }>`. The app's loader
(`attachmentLoaderOf`) downloads through the client and answers what the server said, and checks
nothing: the page judges it (`checkImage`): the media type must be one of PNG, JPEG, GIF or WebP and
the first bytes must say the same, the file must not be empty or over eight MiB, and the blob is
built from a copy with the type the page found. SVG and HTML are refused and no blob is made. A view
can name only an attachment reference (a UUID), so the page fetches `getAttachment` of its own
conversation and nothing else. The gateway forces `content-disposition: attachment` and a sandbox
policy on every download and keeps the stored `content-type`, so a `fetch` body read gives the bytes
and the type unchanged.

## What the sweep and axe can see, and what they cannot

The DOM-safety sweep (`unsafeMarkupIn`) and axe-core (`axeFixtures`) both run over every fixture of
the three conformance suites and the hostile views, when drawn and after each interaction step. The
sweep sees markup a view must not be able to make; axe sees accessibility: names, roles, labels,
list and table structure, ids, heading order and the landmark rules. Neither sees a computed style
or what a browser does with a document, which is for the real-browser check.

`color-contrast` cannot run under jsdom (no layout, no real colours), so axe is told not to run it
there: `catalogue-stylesheet.test.ts` holds each tone to 4.5:1 in light and dark, and the real-browser
axe run (with contrast on) is evidence for the pull request. `region` is off for fixtures, which are
fragments, and on for the page `ConversationViews` makes inside a `main`. Violations are listed
by name and with a reason in `AXE_ALLOWANCES`, a table with no entry today: a violation that cannot
be fixed from the page's own code is named there with why. The test that fails on a stale entry
guards future entries only; while the table is empty it proves nothing. `axe-core` is a
development dependency only: the licence check walks what a workspace needs at run time and never
its development dependencies, and `bundle-build.test.ts` fails if the built page carries any of it.

## The check in a real browser

Nothing in this repository drives a browser, and jsdom is not one. The method that has been used
(and that a change to the catalogue, the stylesheet or the policy should repeat) is: build a scratch
page, outside the repository, that does what `main.ts` does and mounts `ConversationViews` with the
repository's source (`resolve.conditions` with `@sheavly/source`), as a production build with hashed
files; serve it with `startGateway` in front of a fake backend that serves the views channel over
server-sent events, a PNG attachment and an extension action; drive system Chrome with Playwright,
collecting every `securitypolicyviolation`; and assert there is none, that no element has a `style`
attribute, that a press and a submit reach the backend with the session cookie and no `Authorization`
header, that the image becomes a `blob:` URL, that resizing the window from 1200 to 400 px swaps the
runtime, and axe with contrast on. The page must import `zod-jitless.helper` first, as `main.ts` does,
or zod makes a function from a string and Trusted Types reports it. Run axe through the protocol's
evaluate, not `wait_for_function` or `add_script_tag`, which the page's policy blocks.

## Known limits

- Extended components arrive degraded, but `media`, which the page announces and draws live (see
  [Live media](../README.md#live-media)).
- A live view has no input method editor and follows its stream once: a lost stream says so, and
  only a reload follows it again (`followFrames` does not reconnect).
- A change of width class makes a new runtime and loses typed form values and the open state of
  sections, and the keyboard capture of a live view (a gesture on the new view gives it again). A
  live view keeps its last picture across the change: the page holds the newest frame of each
  stream for the conversation. The width class is applied when a view is resolved, so keeping the
  runtime across it would change the runtime, not the page.
- Numbers, percentages, sizes and times in a table follow the browser's locale (`Intl`), so the
  same view reads differently in two browsers.
- The page is drawn with `createRoot` and never hydrated.
- Only Chrome has been checked. Firefox and Safari are untested.
- The page does not mount `ConversationViews` yet: the conversation shell is another issue.

## Lint rules that hold the source

The source of the whole app, the gateway and the page, is checked with five rules that
`@sheavly/eslint-config` provides and `eslint.config.js` spreads in as `webUiConfinement`:
`harness/no-web-html-injection` (no `innerHTML`, `dangerouslySetInnerHTML`, `document.write` and
the other ways to turn a string into markup), `harness/no-web-dynamic-code` (no `eval`,
`new Function`, string timers or a `script` element made by `createElement`),
`harness/no-web-storage` (no `localStorage`, `sessionStorage` or write to `document.cookie`) and
`harness/no-web-testing-import` (production code imports no `testing/` folder and no `.fake`
module) and `harness/no-web-document-keys` (no `keydown`, `keyup` or `keypress` listener on the
document or the window, but the one in `src/catalogue/captured-keys.helper.ts`, which listens only
while the user has captured a live view and stops each key before the page's shortcuts see it).
The page runs under a policy that would refuse the same things in the browser; the rules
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
