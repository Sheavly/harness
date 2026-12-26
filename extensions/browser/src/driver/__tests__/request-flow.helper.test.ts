import { describe, expect, it } from 'vitest';
import type { GuardRequest, GuardVerdict } from '../browser-driver.types.js';
import { plainContext } from '../../testing/fetch-context.fake.js';
import type { FetchContext } from '../fetch-rules.types.js';
import { serveRequest } from '../request-flow.helper.js';
import type { HopRequest, HopResponse, HopSend } from '../request-flow.types.js';

const OK: HopResponse = {
  status: 200,
  headers: {},
  setCookies: [],
  location: null,
  body: new Uint8Array(),
};

function redirect(status: number, location: string | null): HopResponse {
  return { ...OK, status, location };
}

/** A world of pages: each address answers with the response given for it, and what was asked is recorded. */
function world(params: { pages: Record<string, HopResponse>; refused?: readonly string[] }) {
  const asked: GuardRequest[] = [];
  const fetched: HopRequest[] = [];
  const stored: { url: string; setCookies: readonly string[] }[] = [];
  const guard = async (request: GuardRequest): Promise<GuardVerdict> => {
    asked.push(request);

    return params.refused?.includes(request.url)
      ? { allowed: false }
      : { allowed: true, url: request.url, scope: 'public' };
  };
  const fetchHop = async (request: HopSend): Promise<HopResponse> => {
    fetched.push(request);

    return params.pages[request.url] ?? OK;
  };
  const serve = (
    request: Partial<HopRequest> & { url: string },
    navigation = false,
    context: FetchContext = plainContext(),
  ) =>
    serveRequest({
      context,
      navigation,
      reach: 'public',
      guard,
      fetchHop,
      maxHops: 3,
      withCookies: async (url) => (url.includes('cookies') ? { cookie: 'a=1' } : {}),
      storeCookies: async (hop) => {
        stored.push(hop);
      },
      request: { method: 'GET', headers: {}, body: null, ...request },
    });

  return { asked, fetched, stored, serve };
}

describe('serving one request of the browser', () => {
  it('sends nothing when the guard refuses the address', async () => {
    const { serve, fetched } = world({ pages: {}, refused: ['https://a.example/'] });

    expect(await serve({ url: 'https://a.example/' })).toEqual({ kind: 'refused' });
    expect(fetched).toEqual([]);
  });

  it('sends the address the guard answered with, not the one that was asked about', async () => {
    const asked: string[] = [];
    const outcome = await serveRequest({
      context: plainContext(),
      navigation: false,
      reach: 'public',
      maxHops: 1,
      withCookies: async () => ({}),
      storeCookies: async () => undefined,
      guard: async () => ({ allowed: true, url: 'https://normalised.example/', scope: 'public' }),
      fetchHop: async (request) => {
        asked.push(request.url);

        return OK;
      },
      request: { url: 'https://Raw.example/', method: 'GET', headers: {}, body: null },
    });

    expect(outcome.kind).toBe('response');
    expect(asked).toEqual(['https://normalised.example/']);
  });

  it('puts every redirect hop of a script, image or fetch to the guard before it is sent', async () => {
    const { serve, asked, fetched } = world({
      pages: {
        'https://a.example/': redirect(302, 'https://b.example/'),
        'https://b.example/': redirect(301, '/c'),
      },
    });
    const outcome = await serve({ url: 'https://a.example/' });

    expect(outcome.kind).toBe('response');
    expect(asked.map((request) => request.url)).toEqual([
      'https://a.example/',
      'https://b.example/',
      'https://b.example/c',
    ]);
    expect(fetched.map((request) => request.url)).toEqual(asked.map((request) => request.url));
  });

  it('never sends a request to a redirect hop the guard refuses', async () => {
    const { serve, fetched } = world({
      pages: { 'https://a.example/': redirect(302, 'http://127.0.0.1/secret') },
      refused: ['http://127.0.0.1/secret'],
    });

    expect(await serve({ url: 'https://a.example/' })).toEqual({ kind: 'refused' });
    expect(fetched.map((request) => request.url)).toEqual(['https://a.example/']);
  });

  it('gives up after the hop limit', async () => {
    const { serve } = world({
      pages: {
        'https://a.example/': redirect(302, 'https://a.example/1'),
        'https://a.example/1': redirect(302, 'https://a.example/2'),
        'https://a.example/2': redirect(302, 'https://a.example/3'),
        'https://a.example/3': redirect(302, 'https://a.example/4'),
        'https://a.example/4': redirect(302, 'https://a.example/5'),
      },
    });

    expect(await serve({ url: 'https://a.example/' })).toEqual({ kind: 'refused' });
  });

  it.each([null, 'http://[bad', ''])(
    'refuses a redirect that points nowhere (%j)',
    async (location) => {
      const { serve } = world({ pages: { 'https://a.example/': redirect(302, location) } });

      expect(await serve({ url: 'https://a.example/' })).toEqual({ kind: 'refused' });
    },
  );

  it('turns a redirected POST into a GET without its body, and refuses a 307 that would resend it', async () => {
    const body = new Uint8Array([1, 2]);
    const seeOther = world({
      pages: { 'https://a.example/': redirect(303, 'https://b.example/') },
    });
    const resend = world({ pages: { 'https://a.example/': redirect(307, 'https://b.example/') } });

    await seeOther.serve({ url: 'https://a.example/', method: 'POST', body });

    expect(seeOther.fetched[1]).toMatchObject({ method: 'GET', body: null });
    expect(await resend.serve({ url: 'https://a.example/', method: 'POST', body })).toEqual({
      kind: 'refused',
    });
  });

  it('hands a navigation redirect back instead of following it, and does not ask the guard about the target', async () => {
    const { serve, asked, fetched } = world({
      pages: { 'https://a.example/': redirect(302, 'https://b.example/next') },
    });

    expect(await serve({ url: 'https://a.example/' }, true)).toEqual({
      kind: 'redirect',
      to: 'https://b.example/next',
      reach: 'public',
    });
    expect(asked).toEqual([{ url: 'https://a.example/', kind: 'navigation', reach: 'public' }]);
    expect(fetched).toHaveLength(1);
  });

  it('asks about a script, image or fetch as a subresource, and a document as a navigation', async () => {
    const asSubresource = world({ pages: {} });
    const asNavigation = world({ pages: {} });

    await asSubresource.serve({ url: 'https://a.example/' });
    await asNavigation.serve({ url: 'https://a.example/' }, true);

    expect(asSubresource.asked[0]?.kind).toBe('subresource');
    expect(asNavigation.asked[0]?.kind).toBe('navigation');
  });

  describe('the credentials of the page', () => {
    const CREDENTIALS = {
      accept: '*/*',
      authorization: 'Bearer SECRET',
      'proxy-authorization': 'Basic SECRET',
      'x-secret': 'SECRET',
      cookie: 'stale=SECRET',
      referer: 'https://a.example/private?token=SECRET',
    };

    it('send the cookie the browser itself sent to the first address, and none the browser held to a later one of another origin', async () => {
      const { serve, fetched } = world({
        pages: { 'https://a.example/': redirect(302, 'https://b.example/next') },
      });

      await serve({ url: 'https://a.example/', headers: CREDENTIALS });

      expect(fetched).toHaveLength(2);
      expect(fetched.map((request) => request.headers.cookie)).toEqual(['stale=SECRET', undefined]);
    });

    it('go to the address asked for and the redirects within its origin, and no further', async () => {
      const { serve, fetched } = world({
        pages: {
          'https://a.example/': redirect(302, 'https://a.example/same'),
          'https://a.example/same': redirect(302, 'https://b.example/other'),
          'https://b.example/other': redirect(302, 'https://a.example/back'),
        },
      });

      await serve({ url: 'https://a.example/', headers: CREDENTIALS });

      expect(fetched.map((request) => request.url)).toEqual([
        'https://a.example/',
        'https://a.example/same',
        'https://b.example/other',
        'https://a.example/back',
      ]);
      expect(fetched[0]?.headers).toMatchObject({ authorization: 'Bearer SECRET' });
      expect(fetched[1]?.headers).toMatchObject({ 'x-secret': 'SECRET' });

      // Once left behind, a credential is not given back when the chain returns to its origin.
      for (const request of fetched.slice(2)) {
        expect(JSON.stringify(request.headers)).not.toContain('SECRET');
        expect(request.headers.accept).toBe('*/*');
      }

      expect(fetched[2]?.headers.referer).toBe('https://a.example/');
    });
  });

  describe('the cookies of a later address of a chain', () => {
    const SAME_ORIGIN = { documentOrigin: 'https://a.example', cors: false, cookie: 'x=1' };

    it("are the jar's only where the browser would send them: the request had cookies and the chain is of the document's origin", async () => {
      const { serve, fetched } = world({
        pages: { 'https://a.example/': redirect(302, 'https://a.example/cookies') },
      });

      await serve({ url: 'https://a.example/', headers: { cookie: 'x=1' } }, false, SAME_ORIGIN);

      expect(fetched.map((request) => request.headers.cookie)).toEqual(['x=1', 'a=1']);
    });

    it.each([
      ['another origin', 'https://cookies.example/', SAME_ORIGIN],
      ['a request that had no cookies', 'https://a.example/cookies', plainContext()],
    ])('are none for %s', async (_name, next, context) => {
      const { serve, fetched } = world({
        pages: { 'https://a.example/': redirect(302, next) },
      });

      await serve({ url: 'https://a.example/' }, false, context);

      expect(fetched[1]?.headers.cookie).toBeUndefined();
    });
  });

  it('keeps the cookies a redirect hop set when the browser would have, and not those of another origin', async () => {
    const { serve, stored } = world({
      pages: {
        'https://a.example/': { ...redirect(302, 'https://b.example/'), setCookies: ['sid=1'] },
        'https://b.example/': { ...redirect(301, '/c'), setCookies: ['hop=2', 'x=3'] },
      },
    });

    await serve({ url: 'https://a.example/' }, false, {
      documentOrigin: 'https://a.example',
      cors: false,
      cookie: 'x=1',
    });

    expect(stored).toEqual([{ url: 'https://a.example/', setCookies: ['sid=1'] }]);
  });

  it('keeps the cookies of a navigation redirect too, before it hands the redirect back', async () => {
    const { serve, stored } = world({
      pages: {
        'https://a.example/': { ...redirect(302, 'https://b.example/'), setCookies: ['sid=1'] },
      },
    });

    expect(await serve({ url: 'https://a.example/' }, true)).toMatchObject({ kind: 'redirect' });
    expect(stored).toEqual([{ url: 'https://a.example/', setCookies: ['sid=1'] }]);
  });

  it('leaves the cookies of the final response to the browser, which gets that response whole', async () => {
    const { serve, stored } = world({
      pages: { 'https://a.example/': { ...OK, setCookies: ['sid=1'] } },
    });

    await serve({ url: 'https://a.example/' });

    expect(stored).toEqual([]);
  });
});

describe('a redirect of a request that is not in CORS mode', () => {
  const HERE = 'http://page.test';
  const own = (path: string) => `${HERE}${path}`;
  const there = (path: string) => `http://cdn.test${path}`;
  const context = (cors: boolean): FetchContext => ({
    documentOrigin: HERE,
    cors,
    cookie: undefined,
  });

  const credentialed: FetchContext = { ...context(false), cookie: 'sid=1' };
  const carrying = { cookie: 'sid=1', authorization: 'Bearer SECRET', 'x-api-key': 'SECRET' };

  it('is followed out of the origin of the page, and what is sent there carries no cookie, authorization or header of the page', async () => {
    const { serve, fetched } = world({
      pages: { [own('/img')]: redirect(302, there('/pic')) },
    });

    expect((await serve({ url: own('/img'), headers: carrying }, false, credentialed)).kind).toBe(
      'response',
    );
    expect(fetched.map((request) => request.url)).toEqual([own('/img'), there('/pic')]);
    expect(JSON.stringify(fetched[1]?.headers)).not.toMatch(/sid=1|SECRET/u);
    expect(Object.keys(fetched[1]?.headers ?? {})).not.toContain('cookie');
  });

  it('is followed by a second hop too, and the jar is not used for any hop after it left', async () => {
    const { serve, fetched } = world({
      pages: {
        [own('/img')]: redirect(302, there('/pic')),
        [there('/pic')]: redirect(302, own('/cookies')),
      },
    });

    await serve({ url: own('/img'), headers: carrying }, false, credentialed);

    expect(fetched.map((request) => request.url)).toEqual([
      own('/img'),
      there('/pic'),
      own('/cookies'),
    ]);

    for (const request of fetched.slice(1)) {
      expect(request.headers.cookie).toBeUndefined();
      expect(JSON.stringify(request.headers)).not.toContain('SECRET');
    }
  });

  it('keeps no cookie that a hop after it left sets, in the jar or on the answer', async () => {
    const { serve, stored } = world({
      pages: {
        [own('/img')]: { ...redirect(302, there('/pic')), setCookies: ['own=1'] },
        [there('/pic')]: { ...redirect(302, there('/last')), setCookies: ['hop=2'] },
        [there('/last')]: { ...OK, setCookies: ['final=3'] },
      },
    });
    const outcome = await serve({ url: own('/img') }, false, credentialed);

    expect(stored).toEqual([{ url: own('/img'), setCookies: ['own=1'] }]);
    expect(outcome).toMatchObject({ kind: 'response', response: { setCookies: [] } });
  });

  it('puts the hop that left to the guard first and sends nothing when it is refused', async () => {
    const { serve, fetched, asked } = world({
      pages: { [own('/img')]: redirect(302, there('/pic')) },
      refused: [there('/pic')],
    });

    expect(await serve({ url: own('/img') }, false, context(false))).toEqual({ kind: 'refused' });
    expect(asked.map((request) => request.url)).toEqual([own('/img'), there('/pic')]);
    expect(fetched.map((request) => request.url)).toEqual([own('/img')]);
  });

  it.each([
    ['stays on the origin of the page', own('/img'), own('/other'), false],
    ['began on another origin', there('/img'), own('/pic'), false],
    ['is in CORS mode, which has its own rules', own('/img'), there('/pic'), true],
  ])('is followed when it %s', async (_name, start, to, cors) => {
    const { serve } = world({
      pages: {
        [start]: redirect(302, to),
        [to]: { ...OK, headers: cors ? { 'access-control-allow-origin': HERE } : {} },
      },
    });

    expect((await serve({ url: start }, false, context(cors))).kind).toBe('response');
  });
});

describe('a request that needs a preflight and is redirected to another origin', () => {
  const HERE = 'http://page.test';
  const TO = 'http://api.test/items';
  const context: FetchContext = { documentOrigin: HERE, cors: true, cookie: undefined };
  const CUSTOM = { 'x-custom': '1' };
  const allowing: HopResponse = {
    ...OK,
    status: 204,
    headers: {
      'access-control-allow-origin': HERE,
      'access-control-allow-methods': 'PUT',
      'access-control-allow-headers': 'x-custom',
    },
  };

  /** A server by method and address; what was sent to it, and with which headers, is recorded. */
  function serving(answers: Record<string, HopResponse>) {
    const sent: string[] = [];
    const headers: Record<string, Readonly<Record<string, string>>> = {};
    const serve = (request: { method: string; headers: Record<string, string> }) =>
      serveRequest({
        context,
        navigation: false,
        reach: 'public',
        maxHops: 3,
        guard: async (asked) => ({ allowed: true, url: asked.url, scope: 'public' }),
        withCookies: async () => ({}),
        storeCookies: async () => undefined,
        fetchHop: async (hop) => {
          sent.push(`${hop.method} ${hop.url}`);
          headers[`${hop.method} ${hop.url}`] = hop.headers;

          return answers[`${hop.method} ${hop.url}`] ?? OK;
        },
        request: { url: `${HERE}/start`, body: null, ...request },
      });

    return { sent, headers, serve };
  }

  it('is preflighted at the new address for what the page asked, and sent, plainer, when the server allows it', async () => {
    const { sent, headers, serve } = serving({
      [`GET ${HERE}/start`]: redirect(302, TO),
      [`OPTIONS ${TO}`]: allowing,
      [`GET ${TO}`]: { ...OK, headers: { 'access-control-allow-origin': HERE } },
    });

    expect((await serve({ method: 'GET', headers: CUSTOM })).kind).toBe('response');
    expect(sent).toEqual([`GET ${HERE}/start`, `OPTIONS ${TO}`, `GET ${TO}`]);
    // The request that follows has left the header of the page behind, as it does on another origin.
    expect(headers[`GET ${TO}`]).not.toHaveProperty('x-custom');
    expect(headers[`OPTIONS ${TO}`]).toMatchObject({
      'access-control-request-headers': 'x-custom',
    });
  });

  it('is not sent to the new address when the server does not allow it, though what follows would be plain', async () => {
    const { sent, serve } = serving({
      [`GET ${HERE}/start`]: redirect(302, TO),
      [`OPTIONS ${TO}`]: { ...OK, status: 204 },
      [`GET ${TO}`]: { ...OK, headers: { 'access-control-allow-origin': HERE } },
    });

    expect(await serve({ method: 'GET', headers: CUSTOM })).toEqual({ kind: 'refused' });
    expect(sent).toEqual([`GET ${HERE}/start`, `OPTIONS ${TO}`]);
  });

  it('is preflighted for its method too, when a redirect turns it into a GET', async () => {
    const { sent, headers, serve } = serving({
      [`PUT ${HERE}/start`]: redirect(302, TO),
      [`OPTIONS ${TO}`]: { ...OK, status: 204 },
    });

    expect(await serve({ method: 'PUT', headers: {} })).toEqual({ kind: 'refused' });
    expect(sent).toEqual([`PUT ${HERE}/start`, `OPTIONS ${TO}`]);
    expect(headers[`OPTIONS ${TO}`]).toMatchObject({ 'access-control-request-method': 'PUT' });
  });

  it('is not preflighted when it needs none, or when the new address is of its own origin', async () => {
    const simple = serving({
      [`GET ${HERE}/start`]: redirect(302, TO),
      [`GET ${TO}`]: { ...OK, headers: { 'access-control-allow-origin': HERE } },
    });
    const own = serving({
      [`GET ${HERE}/start`]: redirect(302, `${HERE}/other`),
    });

    expect((await simple.serve({ method: 'GET', headers: {} })).kind).toBe('response');
    expect(simple.sent).toEqual([`GET ${HERE}/start`, `GET ${TO}`]);
    expect((await own.serve({ method: 'GET', headers: CUSTOM })).kind).toBe('response');
    expect(own.sent).toEqual([`GET ${HERE}/start`, `GET ${HERE}/other`]);
  });
});
