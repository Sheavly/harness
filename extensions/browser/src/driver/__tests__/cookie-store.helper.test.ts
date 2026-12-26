import { describe, expect, it } from 'vitest';
import { MAX_COOKIES_PER_HOP } from '../driver.constants.js';
import { cookieHeaderOf, keepCookies } from '../cookie-store.helper.js';
import type { StoredCookie } from '../request-flow.types.js';

const NOW = 1_800_000_000;

function store(params: { rejects?: readonly string[] } = {}) {
  const added: string[] = [];
  const reported: unknown[] = [];
  const keep = (setCookies: readonly string[]) =>
    keepCookies({
      url: 'https://shop.example/',
      setCookies,
      nowSeconds: NOW,
      add: async (cookie: StoredCookie) => {
        if (params.rejects?.includes(cookie.name)) {
          throw new Error(`refused ${cookie.name}`);
        }

        added.push(cookie.name);
      },
      report: (caughtError) => reported.push(caughtError),
    });

  return { added, reported, keep };
}

describe('keeping the cookies of a redirect', () => {
  it('keeps each cookie on its own, so one the browser refuses costs the others nothing', async () => {
    const { added, reported, keep } = store({ rejects: ['bad'] });

    await keep(['first=1', 'bad=1', 'last=1']);

    expect(added).toEqual(['first', 'last']);
    expect(reported).toHaveLength(1);
    expect(String(reported[0])).toContain('refused bad');
  });

  it('skips a cookie that is not one without reporting it as a failure of the browser', async () => {
    const { added, reported, keep } = store();

    await keep(['=nothing', 'fine=1', 'bad name=1', '__Host-x=1; Secure; Path=/x']);

    expect(added).toEqual(['fine']);
    expect(reported).toEqual([]);
  });

  it('keeps no more than a hop may set', async () => {
    const { added, keep } = store();

    await keep(Array.from({ length: MAX_COOKIES_PER_HOP + 10 }, (_each, index) => `c${index}=1`));

    expect(added).toHaveLength(MAX_COOKIES_PER_HOP);
  });
});

describe('the cookies a request the driver makes itself carries', () => {
  it('are the ordinary cookies of the jar for its address, joined as a browser writes them', () => {
    expect(
      cookieHeaderOf([
        { name: 'a', value: '1' },
        { name: 'b', value: '2', partitionKey: undefined },
        { name: 'c', value: '3', partitionKey: '' },
      ]),
    ).toEqual({ cookie: 'a=1; b=2; c=3' });
  });

  it('never include a partitioned cookie, whichever partition it is of, since the site of the request is not known', () => {
    expect(
      cookieHeaderOf([
        { name: 'plain', value: '1' },
        { name: 'chips', value: '2', partitionKey: 'https://top.example' },
      ]),
    ).toEqual({ cookie: 'plain=1' });
    expect(
      cookieHeaderOf([{ name: 'chips', value: '2', partitionKey: 'https://top.example' }]),
    ).toEqual({});
  });

  it('have no header at all when there is nothing to send', () => {
    expect(cookieHeaderOf([])).toEqual({});
  });
});

describe('a partitioned cookie of a redirect response', () => {
  it('is not kept, since kept without its partition it would be sent to every site', async () => {
    const { added, reported, keep } = store();

    await keep([
      'plain=1',
      '__Host-chips=1; Secure; Partitioned; SameSite=None; Path=/',
      'other=1; partitioned; Secure; SameSite=None',
    ]);

    expect(added).toEqual(['plain']);
    expect(reported).toEqual([]);
  });
});
