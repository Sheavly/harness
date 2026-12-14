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
| `src/refusal/refusal.helper.ts`                      | `sendForbidden()`: the one fixed 403 every refused request gets, with the security headers                    |
| `src/refusal/refusal.constants.ts`                   | The status and whole body of each fixed answer, and the headers they share                                    |

Nothing here is a public API yet: no other workspace imports this one.

## Docs

- [Design](docs/design.md): how it works, and how to extend it.
- [Security model](docs/security-model.md): what the gateway defends and how, module by module.
