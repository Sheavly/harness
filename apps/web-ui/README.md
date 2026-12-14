# @sheavly/web-ui

The web UI: a loopback gateway that reaches the backend without exposing its token

A browser is reachable by attackers and the backend's token must never reach it, so the web UI
puts a small Node gateway between them: the browser holds at most a session cookie, and the
gateway alone holds the token. The workspace is built up one checked module at a time; this table
is what exists.

| Module                                               | What it does                                                                                                                                                                                            |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/security-headers/security-headers.utils.ts`     | `securityHeaders()`: the Content-Security-Policy and the other security headers of every response                                                                                                       |
| `src/security-headers/security-headers.constants.ts` | The policy's directives and the fixed headers, as literals a review reads one by one                                                                                                                    |
| `src/request-checks/request-checks.utils.ts`         | `checkRequest()`: judges a request's target, Host, method, Sec-Fetch-Site and Origin before any route                                                                                                   |
| `src/request-checks/request-checks.constants.ts`     | What each class of request (page, login, logout, API read, API write) demands of its headers                                                                                                            |
| `src/request-checks/request-checks.types.ts`         | `RouteClass`, `RouteRule`, `CheckedRequest` and `RequestCheck`: the classes of request and the checks' answer                                                                                           |
| `src/http-headers/header-values.utils.ts`            | `headerValues()`: every value of one header from a request's raw header list, so a repeated one is seen                                                                                                 |
| `src/http-headers/content-type.utils.ts`             | `isJsonContentType()`: whether a Content-Type names JSON, the one judgement for every JSON body                                                                                                         |
| `src/http-headers/http-headers.constants.ts`         | `JSON_MEDIA_TYPE`: the one JSON type the gateway's own bodies have                                                                                                                                      |
| `src/refusal/refusal.helper.ts`                      | `sendFixed()`: the fixed answers (403, 404, 408, 413, 502, 504), each with the security headers                                                                                                         |
| `src/refusal/refusal.constants.ts`                   | `FIXED_ANSWERS`: the status and the whole body of each fixed answer, and its fixed headers                                                                                                              |
| `src/refusal/refusal.types.ts`                       | `FixedAnswerName` and `FixedAnswer`: the kinds of fixed answer                                                                                                                                          |
| `src/route-access/route-access.constants.ts`         | `ROUTE_ACCESS`: forward or withhold, for every route of the API (a new route is a type error)                                                                                                           |
| `src/route-access/route-access.utils.ts`             | `matchRoute()`: matches a request to a forwarded route and rebuilds the backend path and query                                                                                                          |
| `src/route-access/route-access.types.ts`             | `RouteAccess`, `ForwardedRoute` and `MatchedRoute`: what the matcher knows about a forwarded route                                                                                                      |
| `src/proxy/backend-target.service.ts`                | `BackendTarget`: the backend's loopback address and the token, which shows itself to no one                                                                                                             |
| `src/proxy/backend-target.constants.ts`              | The hosts a backend may have, its scheme and the fixed message when it is refused                                                                                                                       |
| `src/proxy/proxy.helper.ts`                          | `forwardRequest()`: the streaming reverse proxy, with the token added server-side                                                                                                                       |
| `src/proxy/proxy-headers.utils.ts`                   | The header policy both ways, the body rules of a route and which backend statuses never pass                                                                                                            |
| `src/proxy/proxy.constants.ts`                       | The proxy's time limits, the response headers it passes, the download policy and the header limits                                                                                                      |
| `src/proxy/proxy.types.ts`                           | `ProxyLimits` and `BodyFraming`: the proxy's limits and what a request says about its body                                                                                                              |
| `src/proxy/download-disposition.utils.ts`            | `downloadDisposition()`: a stored file's attachment disposition, with a plain name or a fixed one                                                                                                       |
| `src/proxy/token-scanner.service.ts`                 | `TokenScanner`: stops a backend answer that carries the token, across chunks, in constant memory                                                                                                        |
| `src/proxy/body-limiter.service.ts`                  | `BodyLimiter`: counts a request body as it streams and ends it at its limit or when it stalls                                                                                                           |
| `src/static-files/static-files.helper.ts`            | `loadStaticManifest()`: reads the built page once, at start, into a fixed list of files                                                                                                                 |
| `src/static-files/static-files.constants.ts`         | The page limits (files, depth, size), the servable names and types, and the not-built message                                                                                                           |
| `src/static-files/static-files.types.ts`             | `StaticFile` and `StaticManifest`: the fixed list of page files                                                                                                                                         |
| `src/static-files/static.routes.ts`                  | `handlePage()`: answers a page request from that list, or with the fixed 404                                                                                                                            |
| `src/errors/gateway.errors.ts`                       | `ClientNotBuiltError` and `BackendTargetError` (why it did not start), `BodyTooLargeError` and `BodyIdleError` (a request body past a limit), `TokenInResponseError` (an answer that carried the token) |
| `src/session/session.service.ts`                     | `SessionStore`: the one-time launch code, the sessions it opens, their expiry and logout                                                                                                                |
| `src/session/session.constants.ts`                   | The code, session and cookie limits and names, as literals a review reads one by one                                                                                                                    |
| `src/session/session.types.ts`                       | `SessionStoreOptions`: the store's clock and source of random bytes                                                                                                                                     |
| `src/session/session-cookie.utils.ts`                | `readSessionKey()`, `sessionCookie()`, `expiredSessionCookie()`: the strict cookie reader and writer                                                                                                    |
| `src/session/exchange-body.validator.ts`             | `parseExchangeBody()`: the code in an exchange body, or nothing for any other shape                                                                                                                     |
| `src/session/read-body.helper.ts`                    | `readLimitedBody()`: a request body as text, up to a limit, or nothing when it is larger or the browser left                                                                                            |
| `src/session/exchange.routes.ts`                     | `handleLogin()` and `handleLogout()`: the code exchange (`POST /session`) and the logout                                                                                                                |

Nothing here is a public API yet: no other workspace imports this one.

## Docs

- [Design](docs/design.md): how it works, and how to extend it.
- [Security model](docs/security-model.md): what the gateway defends and how, module by module.
