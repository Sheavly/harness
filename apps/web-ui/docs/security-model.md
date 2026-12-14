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
