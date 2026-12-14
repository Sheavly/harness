import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { sendForbidden } from '../../refusal/refusal.helper.js';
import { securityHeaders } from '../../security-headers/security-headers.utils.js';
import { sendRaw } from '../../testing/raw-request.fake.js';
import { checkRequest } from '../request-checks.utils.js';

// A stand-in for what sits behind the checks: it records every request that gets past them.
let server: Server;
let port: number;
let reached: string[];

beforeEach(async () => {
  reached = [];
  server = createServer((request, response) => {
    const check = checkRequest({
      method: request.method ?? '',
      url: request.url ?? '',
      rawHeaders: request.rawHeaders,
      port: (server.address() as AddressInfo).port,
    });

    if (!check.allowed) {
      sendForbidden({ response });

      return;
    }

    reached.push(`${request.method} ${request.url}`);
    response.end('reached');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as AddressInfo).port;
});

afterEach(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

type RouteCase = {
  name: string;
  method: string;
  target: string;
  fetchSite: 'navigation' | 'same-origin';
  origin: 'ignored' | 'required' | 'if-present';
};

// One case per class of the gateway's table. Every API case stands for the routes of its class:
// which route it is comes after these checks.
const CLASSES: RouteCase[] = [
  { name: 'page', method: 'GET', target: '/', fetchSite: 'navigation', origin: 'ignored' },
  { name: 'page, HEAD', method: 'HEAD', target: '/', fetchSite: 'navigation', origin: 'ignored' },
  {
    name: 'static asset',
    method: 'GET',
    target: '/assets/app-3f2a.js',
    fetchSite: 'navigation',
    origin: 'ignored',
  },
  {
    name: 'code exchange',
    method: 'POST',
    target: '/session',
    fetchSite: 'same-origin',
    origin: 'required',
  },
  {
    name: 'logout',
    method: 'DELETE',
    target: '/session',
    fetchSite: 'same-origin',
    origin: 'required',
  },
  {
    name: 'API read',
    method: 'GET',
    target: '/api/conversations',
    fetchSite: 'same-origin',
    origin: 'if-present',
  },
  {
    name: 'API write (JSON)',
    method: 'POST',
    target: '/api/conversations/c1/messages',
    fetchSite: 'same-origin',
    origin: 'required',
  },
  {
    name: 'API write with PUT',
    method: 'PUT',
    target: '/api/conversations/c1/queue',
    fetchSite: 'same-origin',
    origin: 'required',
  },
  {
    name: 'API delete',
    method: 'DELETE',
    target: '/api/stored/s1',
    fetchSite: 'same-origin',
    origin: 'required',
  },
  {
    name: 'event stream (QUERY)',
    method: 'QUERY',
    target: '/api/conversations/c1/subscribe',
    fetchSite: 'same-origin',
    origin: 'required',
  },
  {
    name: 'attachment upload',
    method: 'POST',
    target: '/api/conversations/c1/attachments?name=a.txt',
    fetchSite: 'same-origin',
    origin: 'required',
  },
  {
    name: 'attachment download',
    method: 'GET',
    target: '/api/conversations/c1/attachments/a1',
    fetchSite: 'same-origin',
    origin: 'if-present',
  },
  {
    name: 'a route the gateway does not forward',
    method: 'PUT',
    target: '/api/credentials/openai',
    fetchSite: 'same-origin',
    origin: 'required',
  },
  {
    name: 'an unknown API path',
    method: 'GET',
    target: '/api/nothing-here',
    fetchSite: 'same-origin',
    origin: 'if-present',
  },
];

/** The headers a real browser sends for a class, with a defect applied by the caller. */
function goodHeaders(params: { routeCase: RouteCase }): string[] {
  const { routeCase } = params;
  const origin = `http://127.0.0.1:${port}`;
  const headers = ['Host', `127.0.0.1:${port}`];

  if (routeCase.fetchSite === 'same-origin') headers.push('Sec-Fetch-Site', 'same-origin');

  if (routeCase.origin === 'required') headers.push('Origin', origin);

  return headers;
}

function send(params: {
  routeCase: RouteCase;
  headers?: string[];
  target?: string;
  method?: string;
}) {
  const { routeCase, headers = goodHeaders({ routeCase }), target, method } = params;

  return sendRaw({
    port,
    method: method ?? routeCase.method,
    target: target ?? routeCase.target,
    headers,
    body: routeCase.method === 'POST' || routeCase.method === 'PUT' ? '{}' : undefined,
  });
}

async function expectRefused(params: { answer: Awaited<ReturnType<typeof send>> }) {
  const { answer } = params;
  const fixedBody = '{"error":{"code":"forbidden"}}';

  expect(answer.status).toBe(403);
  // No unread body or pipelined request is parsed after a refusal.
  expect(answer.headers.connection).toBe('close');
  expect(answer.headers['content-length']).toBe(String(Buffer.byteLength(fixedBody)));
  // An answer to HEAD carries the length of the body and no body.
  expect([fixedBody, '']).toContain(answer.body);

  for (const [name, value] of Object.entries(securityHeaders())) {
    expect(answer.headers[name]).toBe(value);
  }
}

describe('the gateway checks before any route', () => {
  it.each(CLASSES.map((routeCase) => [routeCase.name, routeCase] as const))(
    'lets a well-formed request of the class %s through, once',
    async (_name, routeCase) => {
      const answer = await send({ routeCase });

      expect(answer.status).toBe(200);
      expect(reached).toEqual([`${routeCase.method} ${routeCase.target}`]);
    },
  );

  it.each(CLASSES.map((routeCase) => [routeCase.name, routeCase] as const))(
    'refuses a foreign, repeated or wrong Host before the class %s',
    async (_name, routeCase) => {
      const withoutHost = goodHeaders({ routeCase }).slice(2);
      const hosts = [
        ['Host', 'evil.test'],
        ['Host', `evil.test:${port}`],
        ['Host', `localhost:${port}`],
        ['Host', `127.0.0.1:${port + 1}`],
        ['Host', `127.0.0.1:${port}`, 'Host', `127.0.0.1:${port}`],
        ['Host', `127.0.0.1:${port}`, 'Host', 'evil.test'],
      ];

      for (const host of hosts) {
        await expectRefused({
          answer: await send({ routeCase, headers: [...host, ...withoutHost] }),
        });
      }

      expect(reached).toEqual([]);
    },
  );

  it.each(CLASSES.map((routeCase) => [routeCase.name, routeCase] as const))(
    'refuses an absolute-form, escaped or climbing target before the class %s',
    async (_name, routeCase) => {
      const targets = [
        'http://evil.test/',
        `http://127.0.0.1:${port}${routeCase.target}`,
        '//evil.test/x',
        '/api/../session',
        '/%2e%2e/x',
        '/api/a%2fb',
        '/api//x',
        '/a\\b',
        '/api/conversations/c1/attachments?name=a%2fb.txt',
        '/api/conversations/c1/attachments?name=a%5cb.txt',
        '/api/conversations/c1/attachments?name=a%0ab.txt',
        `/${'a'.repeat(2048)}`,
      ];

      for (const target of targets) {
        await expectRefused({ answer: await send({ routeCase, target }) });
      }

      expect(reached).toEqual([]);
    },
  );

  it.each(
    CLASSES.filter((routeCase) => routeCase.origin === 'required').map(
      (routeCase) => [routeCase.name, routeCase] as const,
    ),
  )('refuses a missing, foreign or null Origin before the class %s', async (_name, routeCase) => {
    const withoutOrigin = goodHeaders({ routeCase }).filter(
      (_value, index, all) => all[index] !== 'Origin' && all[index - 1] !== 'Origin',
    );
    const origins = [
      [],
      ['Origin', 'http://evil.test'],
      ['Origin', 'null'],
      ['Origin', `http://localhost:${port}`],
      ['Origin', `http://127.0.0.1:${port + 1}`],
      ['Origin', `http://127.0.0.1:${port}`, 'Origin', `http://127.0.0.1:${port}`],
    ];

    for (const origin of origins) {
      await expectRefused({
        answer: await send({ routeCase, headers: [...withoutOrigin, ...origin] }),
      });
    }

    expect(reached).toEqual([]);
  });

  it.each(
    CLASSES.filter((routeCase) => routeCase.origin === 'if-present').map(
      (routeCase) => [routeCase.name, routeCase] as const,
    ),
  )('refuses a foreign Origin, but accepts none, on the class %s', async (_name, routeCase) => {
    const base = goodHeaders({ routeCase });

    for (const origin of ['http://evil.test', 'null', `http://127.0.0.1:${port + 1}`]) {
      await expectRefused({
        answer: await send({ routeCase, headers: [...base, 'Origin', origin] }),
      });
    }

    expect(reached).toEqual([]);

    const answer = await send({
      routeCase,
      headers: [...base, 'Origin', `http://127.0.0.1:${port}`],
    });

    expect(answer.status).toBe(200);
  });

  it.each(
    CLASSES.filter((routeCase) => routeCase.fetchSite === 'same-origin').map(
      (routeCase) => [routeCase.name, routeCase] as const,
    ),
  )('refuses any Sec-Fetch-Site but same-origin before the class %s', async (_name, routeCase) => {
    const withoutSite = goodHeaders({ routeCase }).filter(
      (_value, index, all) =>
        all[index] !== 'Sec-Fetch-Site' && all[index - 1] !== 'Sec-Fetch-Site',
    );
    const sites = [
      [],
      ['Sec-Fetch-Site', 'cross-site'],
      ['Sec-Fetch-Site', 'same-site'],
      ['Sec-Fetch-Site', 'none'],
      ['Sec-Fetch-Site', 'same-origin', 'Sec-Fetch-Site', 'same-origin'],
    ];

    for (const site of sites) {
      await expectRefused({
        answer: await send({ routeCase, headers: [...withoutSite, ...site] }),
      });
    }

    expect(reached).toEqual([]);
  });

  it.each(
    CLASSES.filter((routeCase) => routeCase.fetchSite === 'navigation').map(
      (routeCase) => [routeCase.name, routeCase] as const,
    ),
  )(
    'refuses a cross-site or same-site page request before the class %s',
    async (_name, routeCase) => {
      const base = goodHeaders({ routeCase });

      for (const site of ['cross-site', 'same-site']) {
        await expectRefused({
          answer: await send({ routeCase, headers: [...base, 'Sec-Fetch-Site', site] }),
        });
      }

      expect(reached).toEqual([]);

      for (const site of [['Sec-Fetch-Site', 'none'], ['Sec-Fetch-Site', 'same-origin'], []]) {
        expect((await send({ routeCase, headers: [...base, ...site] })).status).toBe(200);
      }
    },
  );

  it.each(CLASSES.map((routeCase) => [routeCase.name, routeCase] as const))(
    'refuses a method the class %s does not take, a preflight included',
    async (_name, routeCase) => {
      for (const method of ['OPTIONS', 'PATCH', 'TRACE']) {
        await expectRefused({ answer: await send({ routeCase, method }) });
      }

      expect(reached).toEqual([]);
    },
  );

  it('lets a GET for any other path through to the lookup, which answers it, and refuses any other method', async () => {
    const [pageClass] = CLASSES;

    if (pageClass === undefined) throw new Error('A class is missing');

    const read = await send({ routeCase: pageClass, target: '/some/other/path.js' });

    expect(read.status).toBe(200);
    expect(reached).toEqual(['GET /some/other/path.js']);

    for (const method of ['POST', 'PUT', 'DELETE', 'PATCH', 'QUERY', 'OPTIONS', 'TRACE']) {
      await expectRefused({
        answer: await send({ routeCase: pageClass, target: '/some/other/path.js', method }),
      });
    }

    expect(reached).toEqual(['GET /some/other/path.js']);
  });

  it('lets the longest target through, 2048 characters, and refuses one more', async () => {
    const [pageClass] = CLASSES;

    if (pageClass === undefined) throw new Error('A class is missing');

    const atLimit = `/${'a'.repeat(2047)}`;

    expect((await send({ routeCase: pageClass, target: atLimit })).status).toBe(200);
    expect(reached).toEqual([`GET ${atLimit}`]);
    await expectRefused({
      answer: await send({ routeCase: pageClass, target: `/${'a'.repeat(2048)}` }),
    });
  });

  it('answers a preflight with the refusal and no CORS header', async () => {
    const answer = await sendRaw({
      port,
      method: 'OPTIONS',
      target: '/api/conversations',
      headers: [
        'Host',
        `127.0.0.1:${port}`,
        'Origin',
        'http://evil.test',
        'Access-Control-Request-Method',
        'POST',
      ],
    });

    await expectRefused({ answer });
    expect(
      Object.keys(answer.headers).filter((name) => name.startsWith('access-control-')),
    ).toEqual([]);
  });

  it('gives every refusal the same body and the same headers, so none names its cause', async () => {
    const first = CLASSES.find((routeCase) => routeCase.name === 'page');
    const second = CLASSES.find((routeCase) => routeCase.name === 'API write (JSON)');

    if (first === undefined || second === undefined) throw new Error('A class is missing');

    const answers = [
      await send({ routeCase: first, headers: ['Host', 'evil.test'] }),
      await send({ routeCase: second, headers: goodHeaders({ routeCase: second }).slice(0, 2) }),
      await send({ routeCase: second, target: '/api/../x' }),
    ];

    for (const answer of answers) await expectRefused({ answer });

    const withoutDate = answers.map(({ headers: { date: _date, ...headers } }) =>
      JSON.stringify(headers),
    );

    expect(new Set(withoutDate).size).toBe(1);
    expect(reached).toEqual([]);
  });

  it('reflects nothing of the request into its refusal', async () => {
    const answer = await sendRaw({
      port,
      method: 'POST',
      target: '/api/x',
      headers: ['Host', 'reflected-host.test', 'Origin', 'http://reflected-origin.test'],
    });
    const everything = JSON.stringify(answer);

    expect(everything).not.toContain('reflected');
    expect(everything).not.toContain('/api/x');
  });
});
