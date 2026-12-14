# @sheavly/web-ui

The web UI: a loopback gateway that reaches the backend without exposing its token

A browser is reachable by attackers and the backend's token must never reach it, so the web UI
puts a small Node gateway between them: the browser holds at most a session cookie, and the
gateway alone holds the token. The workspace is built up one checked module at a time; this table
is what exists.

| Module                                               | What it does                                                                                      |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `src/security-headers/security-headers.utils.ts`     | `securityHeaders()`: the Content-Security-Policy and the other security headers of every response |
| `src/security-headers/security-headers.constants.ts` | The policy's directives and the fixed headers, as literals a review reads one by one              |

Nothing here is a public API yet: no other workspace imports this one.

## Docs

- [Design](docs/design.md): how it works, and how to extend it.
- [Security model](docs/security-model.md): what the gateway defends and how, module by module.
