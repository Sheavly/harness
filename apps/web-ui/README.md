# @sheavly/web-ui

The web UI: a loopback gateway that reaches the backend without exposing its token

A browser is reachable by attackers and the backend's token must never reach it, so the web UI
puts a small Node gateway between them: the browser holds at most a session cookie, and the
gateway alone holds the token. The workspace is built up one checked module at a time; this table
is what exists.

| Module                                               | What it does                                                                                                  |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `src/security-headers/security-headers.utils.ts`     | `securityHeaders()`: the Content-Security-Policy and the other security headers of every response             |
| `src/security-headers/security-headers.constants.ts` | The policy's directives and the fixed headers, as literals a review reads one by one                          |
| `src/request-checks/request-checks.utils.ts`         | `checkRequest()`: judges a request's target, Host, method, Sec-Fetch-Site and Origin before any route         |
| `src/request-checks/request-checks.constants.ts`     | What each class of request (page, login, logout, API read, API write) demands of its headers                  |
| `src/request-checks/request-checks.types.ts`         | `RouteClass`, `RouteRule`, `CheckedRequest` and `RequestCheck`: the classes of request and the checks' answer |
| `src/refusal/refusal.helper.ts`                      | `sendForbidden()`, `sendNotFound()`: the one fixed 403 and the one fixed 404, with the security headers       |
| `src/refusal/refusal.constants.ts`                   | The status and whole body of each fixed answer, and the headers they share                                    |
| `src/static-files/static-files.helper.ts`            | `loadStaticManifest()`: reads the built page once, at start, into a fixed list of files                       |
| `src/static-files/static-files.constants.ts`         | The page limits (files, depth, size), the servable names and types, and the not-built message                 |
| `src/static-files/static-files.types.ts`             | `StaticFile` and `StaticManifest`: the fixed list of page files                                               |
| `src/static-files/static.routes.ts`                  | `handlePage()`: answers a page request from that list, or with the fixed 404                                  |
| `src/errors/gateway.errors.ts`                       | `ClientNotBuiltError`: the page is missing or unusable at start                                               |
| `src/session/session.service.ts`                     | `SessionStore`: the one-time launch code, the sessions it opens, their expiry and logout                      |
| `src/session/session.constants.ts`                   | The code, session and cookie limits and names, as literals a review reads one by one                          |
| `src/session/session.types.ts`                       | `SessionStoreOptions`: the store's clock and source of random bytes                                           |
| `src/session/session-cookie.utils.ts`                | `readSessionKey()`, `sessionCookie()`, `expiredSessionCookie()`: the strict cookie reader and writer          |
| `src/session/exchange-body.validator.ts`             | `parseExchangeBody()`: the code in an exchange body, or nothing for any other shape                           |
| `src/session/read-body.helper.ts`                    | `readLimitedBody()`: a request body as text, up to a limit, or nothing when it is larger or the browser left  |
| `src/session/exchange.routes.ts`                     | `handleLogin()` and `handleLogout()`: the code exchange (`POST /session`) and the logout                      |

Nothing here is a public API yet: no other workspace imports this one.

## Docs

- [Design](docs/design.md): how it works, and how to extend it.
- [Security model](docs/security-model.md): what the gateway defends and how, module by module.
