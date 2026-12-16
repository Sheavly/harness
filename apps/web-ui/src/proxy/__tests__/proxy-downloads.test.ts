import { describe, expect, it } from 'vitest';
import { securityHeaders } from '../../security-headers/security-headers.utils.js';
import { useProxyFixture } from '../../testing/use-proxy-fixture.fake.js';

// A stored file is attacker-chosen content served from the page's own origin. Whatever the backend
// says about it, the browser must get a sandboxed attachment, and no backend policy may replace
// the gateway's own.
const fixture = useProxyFixture();

const SANDBOX = "sandbox; default-src 'none'";
const PAGE_POLICY = securityHeaders()['content-security-policy'];
const SCRIPT_HTML = '<!doctype html><script>alert(document.cookie)</script>';
const SCRIPT_SVG = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>';

describe('a stored file the backend serves with a type that can run script', () => {
  const cases = [
    {
      name: 'text/html with no disposition at all',
      headers: { 'content-type': 'text/html' },
      body: SCRIPT_HTML,
      disposition: 'attachment; filename="download"',
    },
    {
      name: 'image/svg+xml with no disposition at all',
      headers: { 'content-type': 'image/svg+xml' },
      body: SCRIPT_SVG,
      disposition: 'attachment; filename="download"',
    },
    {
      name: 'text/html with an inline disposition',
      headers: { 'content-type': 'text/html', 'content-disposition': 'inline' },
      body: SCRIPT_HTML,
      disposition: 'attachment; filename="download"',
    },
    {
      name: 'image/svg+xml with an inline disposition and a name',
      headers: {
        'content-type': 'image/svg+xml',
        'content-disposition': 'inline; filename="x.svg"',
      },
      body: SCRIPT_SVG,
      disposition: 'attachment; filename="x.svg"',
    },
    {
      name: 'text/html with a hostile policy of its own',
      headers: {
        'content-type': 'text/html',
        'content-security-policy': "script-src 'unsafe-inline' 'unsafe-eval'",
      },
      body: SCRIPT_HTML,
      disposition: 'attachment; filename="download"',
    },
    {
      name: 'text/html with a weaker sandbox of its own',
      headers: {
        'content-type': 'text/html',
        'content-security-policy': 'sandbox allow-scripts allow-same-origin',
        'content-disposition': 'attachment; filename="../../x.html"',
      },
      body: SCRIPT_HTML,
      disposition: 'attachment; filename="download"',
    },
  ];

  it.each(cases)(
    'reaches the browser as a sandboxed attachment, with exactly these headers: $name',
    async ({ headers, body, disposition }) => {
      fixture.backend.handle(({ response }) => {
        response.writeHead(200, headers);
        response.end(body);
      });

      const answer = await fixture.send({
        method: 'GET',
        target: '/api/conversations/c1/attachments/a1',
        extra: ['Content-Length', '0'],
      });

      expect(answer.status).toBe(200);
      expect(answer.body).toBe(body);
      expect(answer.headers['content-security-policy']).toBe(SANDBOX);
      expect(answer.headers['content-disposition']).toBe(disposition);
      expect(answer.headers['x-content-type-options']).toBe('nosniff');
      expect(answer.headers['cache-control']).toBe('no-store');
      expect(answer.headers['content-type']).toBe(headers['content-type']);
    },
  );
});

describe('every other answer from the backend', () => {
  it.each([
    ['a conversation list', 'GET', '/api/conversations'],
    ['a health check', 'GET', '/api/health'],
    ['a conversation', 'GET', '/api/conversations/c1'],
  ])(
    'carries the gateway policy and nosniff, never the backend one: %s',
    async (_name, method, target) => {
      fixture.backend.handle(({ response }) => {
        response.writeHead(200, {
          'content-type': 'text/html',
          'content-security-policy': "script-src 'unsafe-inline'",
          'content-disposition': 'inline',
          'x-content-type-options': 'sniff',
        });
        response.end(SCRIPT_HTML);
      });

      const answer = await fixture.send({ method, target, extra: ['Content-Length', '0'] });

      expect(answer.status).toBe(200);
      expect(answer.headers['content-security-policy']).toBe(PAGE_POLICY);
      expect(answer.headers['x-content-type-options']).toBe('nosniff');
      expect(answer.headers['content-disposition']).toBeUndefined();
    },
  );
});
