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

| Setting                        | Default | What it does                                                        |
| ------------------------------ | ------- | ------------------------------------------------------------------- |
| `browser.headless`             | `true`  | Run without a window.                                               |
| `browser.allowed-origins`      | empty   | Origins that need no approval; never overrides the built-in policy. |
| `browser.blocked-origins`      | empty   | Origins that are always refused; wins over the allowed ones.        |
| `browser.executable-path`      | empty   | The browser program; empty looks in the usual places.               |
| `browser.max-page-bytes`       | 50000   | The most bytes of page text returned to the model.                  |
| `browser.max-screenshot-bytes` | 1000000 | The most bytes of one screenshot returned.                          |
| `browser.max-pages`            | 1       | The most pages open at once.                                        |
| `browser.action-timeout-ms`    | 15000   | How long one action may take.                                       |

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
- **Hosts.** `localhost` and `*.localhost`, `.local`, `.internal`, `.lan`, `.home.arpa` and a few
  more private suffixes, and any name with no dot (it resolves through the machine's own search
  domains) are refused. IPv4 loopback, this-network, private, carrier-grade NAT, link-local
  (with the cloud metadata address), documentation, benchmarking, multicast and reserved ranges
  are refused; IPv6 is allowed only inside global unicast (`2000::/3`), minus documentation and
  protocol-assignment ranges, and an address that embeds IPv4 (mapped, NAT64, 6to4) is public
  only when the embedded address is.
- **Origins.** The canonical form is `scheme://host[:port]`: lower case, punycode host (so a
  look-alike name is shown as `xn--...`), no trailing dot, default port left out. `example.com.`
  and `example.com` are one origin, so a block entry cannot be dodged with a dot.
- **The block list wins; the allow list skips only the question.** `blockedOrigins` always
  refuses. The allow list (`browser.allowed-origins`) is not an input of `decideUrl` at all: it is
  read after the policy has allowed a URL, only to skip the approval, so an allowed
  `http://localhost` is still refused. `parseOriginList` reads either setting into canonical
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
   comes after the policy, so an allowed `http://localhost` is still refused.
4. **The question**, through the `APPROVALS` service (grants `approval:request` and
   `approval:keep`), offering approve (this visit only), allow for the session (what it keeps is
   the origin) and skip. The question names the tool and the origin and nothing from the URL's
   path, its query or the page, and a look-alike name is shown in its punycode form.

It fails closed. When no UI can answer (`canAsk` is false), when the approvals service throws or
rejects, when it never answers within `APPROVAL_TIMEOUT_MS` (the question is withdrawn), when the
tool call is cancelled, or when the answer is anything but a clear approve or allow for the
session, the visit is refused. Only a real answer is remembered: a failure or a time-out is not a
denial, so the next visit asks again. A throwing approvals service is reported through the
extension's problem callback, with the visit refused and the run going on. Visits to one new origin
that arrive together share one question, and it is withdrawn when the last of them is cancelled.

One gate serves one session, so a sub-agent that shares the extension shares what the user allowed.

## One door to Playwright

`driver/playwright-driver.service.ts` is the only file that imports `playwright-core`. It is a
`service` file (it owns the browser) rather than a file with a name of its own, because every
module file has one of the repository's file kinds. Later parts of the extension add navigation,
interception and pages to it, so the URL policy has one door to guard. A browser that cannot
start is a `BrowserUnavailableError` with a fixed message: it names no path and repeats nothing
the library said.

## The dependency

`playwright-core` 1.66.1 (Apache-2.0) drives a browser that is already on the machine. It has no
install script and no dependencies of its own, and this extension never downloads a browser: a
missing one is an error that says how to install one.
