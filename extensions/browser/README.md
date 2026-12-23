# @sheavly/browser

Browser tools for agents: guarded Playwright pages, URL policy and approvals.

`createBrowserExtension()` is the extension. Its `sheavly.json` names it, its dependency on
`agents`, the services it requires (`sub-agents`, `main-session`, `background-tasks`,
`approvals`), the grants it holds, the tools, the `browser.session` work kind and the settings.
It drives a browser already on the machine through `playwright-core` and never downloads one.

```ts
import { createBrowserExtension } from '@sheavly/browser/browser/browser.helper';

const browser = createBrowserExtension();
```

| Module     | What it holds            |
| ---------- | ------------------------ |
| `browser/` | `createBrowserExtension` |

By default a page that was allowed to load can send what it holds, including text the agent typed
into it, to any public origin without a question: only a navigation of the page itself asks. Turn
on the user setting `browser.block-third-party-requests` (strict mode) to refuse every request for
an origin other than the page's own, one allowed for the session and `browser.allowed-origins`,
before anything is sent. Origins are compared whole (scheme, host and port), so a page's own
subdomains and CDNs are blocked too and the page may look or work worse. See "Known limits" in the
design doc.

Internal (not API): the `driver` module is the `BrowserDriver` port and `PlaywrightDriver`, the
only files that call Playwright (`playwright-*.service.ts`); the `session` module is the one
browser of a session (`BrowserSessions`), run as the `browser.session` work; the `settings` module
reads the manifest's settings; the `url-policy` module decides which URLs the browser may visit
(`decideUrl`, `parseOriginList`), with no browser and no network; the `approval` module is the
gate every visit goes through (`OriginApprovals`): the policy, then the session's memory, then
the allowed origins, then the user.

## Docs

- [Design](docs/design.md): how it works, and how to extend it. Its "Known limits" section lists
  what does not work (streaming responses, WebSockets, bot checks that read the TLS fingerprint,
  proxies) and why.
