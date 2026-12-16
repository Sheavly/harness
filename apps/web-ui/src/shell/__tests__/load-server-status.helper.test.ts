import { describe, expect, it } from 'vitest';
import { fakeShell } from '../../testing/shell-environment.fake.js';
import { loadServerStatus } from '../load-server-status.helper.js';

const CODE = 'aB3_-'.repeat(8) + 'xyz';
const HEALTH = { status: 'ok', serverVersion: '1.2.3', protocolVersion: '0.4.5' };

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/** A gateway that takes the code and answers the health check as the test says. */
function gateway(params: { session?: number; health?: () => Response } = {}) {
  const { session = 204, health = () => json(HEALTH) } = params;

  return (call: { url: URL }) =>
    call.url.pathname === '/session' ? new Response(null, { status: session }) : health();
}

describe('the page starting up', () => {
  it('trades the code, then shows the server version it got through the gateway', async () => {
    const shell = fakeShell({ code: CODE, answer: gateway() });

    expect(await loadServerStatus({ env: shell.env })).toEqual({
      kind: 'ready',
      serverVersion: '1.2.3',
      protocolVersion: '0.4.5',
    });
    expect(shell.calls.map((call) => `${call.method} ${call.url.pathname}`)).toEqual([
      'POST /session',
      'GET /api/health',
    ]);
  });

  it('asks for the version with the cookie of its own origin and no Authorization header', async () => {
    const shell = fakeShell({ code: CODE, answer: gateway() });

    await loadServerStatus({ env: shell.env });

    for (const call of shell.calls) {
      expect(call.url.origin).toBe(shell.origin);
      expect(call.headers.has('authorization')).toBe(false);
      expect(call.credentials).toBe('same-origin');
      // The exchange follows no redirect; the client reads a public route's redirect as an answer
      // it refuses (`manual`), so neither one is ever sent anywhere else.
      expect(call.redirect).toBe(call.url.pathname === '/session' ? 'error' : 'manual');
    }
  });

  it('goes straight to the version when the address holds no code (a reload)', async () => {
    const shell = fakeShell({ answer: gateway() });

    expect((await loadServerStatus({ env: shell.env })).kind).toBe('ready');
    expect(shell.calls.map((call) => call.url.pathname)).toEqual(['/api/health']);
  });

  it('says the link was used when the gateway refuses the code, and asks nothing more', async () => {
    const shell = fakeShell({ code: CODE, answer: gateway({ session: 403 }) });

    expect(await loadServerStatus({ env: shell.env })).toEqual({ kind: 'link-used' });
    expect(shell.calls.map((call) => call.url.pathname)).toEqual(['/session']);
  });

  it('says the server is unreachable when the exchange gets no answer, and asks nothing more', async () => {
    const shell = fakeShell({ code: CODE });

    expect(await loadServerStatus({ env: shell.env })).toEqual({ kind: 'unreachable' });
    expect(shell.calls).toHaveLength(1);
  });

  it('says there is no session when the version is refused with the gateway 403', async () => {
    const shell = fakeShell({
      answer: gateway({ health: () => json({ error: { code: 'forbidden' } }, 403) }),
    });

    expect(await loadServerStatus({ env: shell.env })).toEqual({ kind: 'no-session' });
  });

  it.each([
    ['a 502 from the gateway', () => json({ error: { code: 'backend_unavailable' } }, 502)],
    ['a 504 from the gateway', () => json({ error: { code: 'backend_timeout' } }, 504)],
    ['a 404', () => json({ error: { code: 'not_found' } }, 404)],
    ['an answer that is not a version', () => json({ status: 'ok' })],
    ['an answer that is not JSON', () => new Response('<html>', { status: 200 })],
    ['a redirect', () => new Response(null, { status: 302, headers: { location: '/x' } })],
  ])('says the server is unreachable on %s', async (_name, health) => {
    const shell = fakeShell({ answer: gateway({ health }) });

    expect(await loadServerStatus({ env: shell.env })).toEqual({ kind: 'unreachable' });
  });

  it('draws a version of 64 characters and not one of 65, which is the fixed error', async () => {
    const long = (length: number) => `1.0.0-${'a'.repeat(length - '1.0.0-'.length)}`;
    const answerWith = (serverVersion: string, protocolVersion: string) =>
      fakeShell({
        answer: gateway({ health: () => json({ ...HEALTH, serverVersion, protocolVersion }) }),
      });

    expect(long(64)).toHaveLength(64);
    expect(await loadServerStatus({ env: answerWith(long(64), '0.4.5').env })).toMatchObject({
      kind: 'ready',
    });
    expect(await loadServerStatus({ env: answerWith(long(65), '0.4.5').env })).toEqual({
      kind: 'unreachable',
    });
    expect(await loadServerStatus({ env: answerWith('1.2.3', long(65)).env })).toEqual({
      kind: 'unreachable',
    });
  });

  it('says the server is unreachable when the request fails', async () => {
    const shell = fakeShell({});

    expect(await loadServerStatus({ env: shell.env })).toEqual({ kind: 'unreachable' });
  });
});
