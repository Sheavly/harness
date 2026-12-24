import { describe, expect, it } from 'vitest';
import type { GuardRequest, GuardVerdict } from '../browser-driver.types.js';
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
  const serve = (request: Partial<HopRequest> & { url: string }, navigation = false) =>
    serveRequest({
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

    it('never send the cookie the browser held, to the first address or a later one', async () => {
      const { serve, fetched } = world({
        pages: { 'https://a.example/': redirect(302, 'https://a.example/next') },
      });

      await serve({ url: 'https://a.example/', headers: CREDENTIALS });

      expect(fetched).toHaveLength(2);
      expect(fetched.map((request) => request.headers.cookie)).toEqual([undefined, undefined]);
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

  it("adds the browser's cookies for each address it sends to", async () => {
    const { serve, fetched } = world({
      pages: { 'https://a.example/': redirect(302, 'https://cookies.example/') },
    });

    await serve({ url: 'https://a.example/' });

    expect(fetched.map((request) => request.headers.cookie)).toEqual([undefined, 'a=1']);
  });

  it('keeps the cookies a redirect hop set before it follows the redirect, and the next hop carries them', async () => {
    const { serve, stored } = world({
      pages: {
        'https://a.example/': { ...redirect(302, 'https://b.example/'), setCookies: ['sid=1'] },
        'https://b.example/': { ...redirect(301, '/c'), setCookies: ['hop=2', 'x=3'] },
      },
    });

    await serve({ url: 'https://a.example/' });

    expect(stored).toEqual([
      { url: 'https://a.example/', setCookies: ['sid=1'] },
      { url: 'https://b.example/', setCookies: ['hop=2', 'x=3'] },
    ]);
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
