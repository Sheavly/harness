import { describe, expect, it } from 'vitest';
import { MAX_COOKIES_PER_HOP } from '../driver.constants.js';
import { keepCookies } from '../cookie-store.helper.js';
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
