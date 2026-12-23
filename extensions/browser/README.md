# @sheavly/browser

Browser tools for agents: guarded Playwright pages, URL policy and approvals.

`createBrowserExtension()` is the extension. Its `sheavly.json` names it, its dependency on
`agents`, the services it requires (`sub-agents`, `session-info`, `background-tasks`,
`approvals`), the grants it holds, the tools, the `browser.session` work kind and the settings.
It drives a browser already on the machine through `playwright-core` and never downloads one.

```ts
import { createBrowserExtension } from '@sheavly/browser/browser/browser.helper';

const browser = createBrowserExtension();
```

| Module     | What it holds            |
| ---------- | ------------------------ |
| `browser/` | `createBrowserExtension` |

Internal (not API): the `driver` module holds `PlaywrightDriver`, the one file that calls
Playwright; the `settings` module reads the manifest's settings; the `url-policy` module decides
which URLs the browser may visit (`decideUrl`, `parseOriginList`), with no browser and no network;
the `approval` module is the gate every visit goes through (`OriginApprovals`): the policy, then
the session's memory, then the allowed origins, then the user.

## Docs

- [Design](docs/design.md): how it works, and how to extend it.
