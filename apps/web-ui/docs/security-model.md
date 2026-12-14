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

The headers limit what a page may do once it loads. They do not decide who may reach the gateway.
