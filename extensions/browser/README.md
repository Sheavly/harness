# @sheavly/browser

Browser tools for agents: guarded Playwright pages, URL policy and approvals.

`createBrowserExtension()` is the extension. Its `sheavly.json` names it, its dependency on
`agents`, the services it requires (`sub-agents`, `main-session`, `session-info`,
`background-tasks`, `approvals`), the grants it holds, the tools, the `browser.session` work kind and the settings.
It drives a browser already on the machine through `playwright-core` and never downloads one.

```ts
import { createBrowserExtension } from '@sheavly/browser/browser/browser.helper';

const browser = createBrowserExtension();
```

| Module     | What it holds            |
| ---------- | ------------------------ |
| `browser/` | `createBrowserExtension` |

Each agent (the main one and every sub-agent) has a browser of its own, started on its first call:
its own process, profile, page, console and size, so parallel agents never move each other's page,
and no login or cookie is shared between agents. At most 4 browsers are open at once; a call past
that fails at once and tells the model to close one with `browser_close` or wait. What the user
answers about a site, the allow and block lists and the settings are shared by all agents.

The tools, all on the calling agent's browser. Each takes plain fields (never a task or session
id), goes through the URL policy and the approval gate, caps what it returns, returns page content
as untrusted data, and says only a fixed sentence when it fails:

| Tool                   | Input                                                                          | What it does                                                                                                                               |
| ---------------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `browser_open`         | `url`                                                                          | Starts the browser if needed and visits a page.                                                                                            |
| `browser_navigate`     | `url`                                                                          | Visits another page in the open browser.                                                                                                   |
| `browser_snapshot`     | none                                                                           | The page as an accessibility tree, with `[ref=...]`.                                                                                       |
| `browser_screenshot`   | none                                                                           | A JPEG of the window, as an image, within a byte cap.                                                                                      |
| `browser_click`        | `ref` or `x`, `y`; `button?`, `clicks?`, `hold_ms?`, `shift?`                  | Clicks an element or a point: left, right (context menu) or middle, once to three times, held, with Shift.                                 |
| `browser_type`         | `ref`, `text`, `submit?`                                                       | Types into it, and presses Enter if asked.                                                                                                 |
| `browser_resize`       | `width`, `height` or `preset`; `touch?`, `mobile?`, `device_scale_factor?`     | Sets what the page area is like: its size (320 to 3840 by 320 to 2160), touch, a phone layout, how sharp. Presets: phone, tablet, desktop. |
| `browser_pointer`      | `action`: hover, scroll, wheel, drag, path                                     | The mouse, aimed at an element or a point: hover, scroll, wheel turns, drags (also by a point or an offset), a path of points.             |
| `browser_keyboard`     | `action`: press, down, up, type                                                | A key or chord from an allow-list, a key held and let go, a text typed key by key.                                                         |
| `browser_select`       | `ref`, `value` or `label`                                                      | Chooses an option of a native select.                                                                                                      |
| `browser_touch`        | `action`: tap, double_tap, long_press, swipe, fling, pinch, two_finger, rotate | Fingers on a touch screen (turn touch on with `browser_resize`): touch and pointer events a page handles as on a phone.                    |
| `browser_history`      | `action`: back, forward, reload                                                | One page back or forward, or the page again (held to the same address rules).                                                              |
| `browser_console`      | none                                                                           | What the page logged, threw and failed to load since the last read.                                                                        |
| `browser_extract_text` | none                                                                           | The visible text of the page.                                                                                                              |
| `browser_close`        | none                                                                           | Ends the browser and discards everything it stored.                                                                                        |

The agent can open local development servers (`localhost`, `127.0.0.1`) and devices on the local
network (`192.168.x.x`, `10.x.x.x`, `*.local`, `*.lan`) with no question by default. Text on a page
can steer the agent to any such address and what it reads there can be sent out, so the user
setting `browser.ask-before-visit` turns the question back on: each origin, port included, is then
asked about once, or listed in `browser.allowed-origins`. A public page can never make the browser reach this
machine or the local network by any route, a page on the local network reaches the network but not
this machine, and cloud metadata and link-local addresses are never reached.

A fetch, an XHR or an event stream to a local address is made by the browser itself, through a
proxy on the loopback address that forwards nothing without a one-time ticket the extension made
for exactly that request, so a local app's server-sent events and streamed responses reach the page
as they are sent, and a dev server's hot reload works over a relayed WebSocket. Public addresses
are still buffered and their sockets closed, and local https is not supported.

By default a page that was allowed to load can send what it holds, including text the agent typed
into it, to any public origin without a question: only a navigation of the page itself asks. Turn
on the user setting `browser.block-third-party-requests` (strict mode) to refuse every request for
an origin other than the page's own, one allowed for the session and `browser.allowed-origins`,
before anything is sent. Origins are compared whole (scheme, host and port), so a page's own
subdomains and CDNs are blocked too and the page may look or work worse. See "Known limits" in the
design doc.

Internal (not API): the `tools` module builds those tools (`createBrowserTools`); the `driver` module is the `BrowserDriver` port and `PlaywrightDriver`, the
only files that call Playwright (`playwright-*.service.ts`); the `session` module is the
browser of one agent session (`BrowserSessions`), run as the `browser.session` work owned by that
session, and the `BrowserFleet` holding one per agent, capped; the `settings` module
reads the manifest's settings; the `url-policy` module decides which URLs the browser may visit
(`decideUrl`, `parseOriginList`), with no browser and no network; the `approval` module is the
gate every visit goes through (`OriginApprovals`): the policy, then the session's memory, then
the allowed origins, then the user.

## Docs

- [Design](docs/design.md): how it works, and how to extend it. Its "Known limits" section lists
  what does not work (public streaming responses, WebSockets, bot checks that read the TLS fingerprint,
  proxies) and why.
