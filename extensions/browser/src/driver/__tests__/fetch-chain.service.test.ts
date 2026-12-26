import { describe, expect, it } from 'vitest';
import { FetchChain } from '../fetch-chain.service.js';
import { ORIGIN_ACTING_RESPONSE_HEADERS } from '../fetch-rules.constants.js';

const HERE = 'http://page.test';
const own = (path: string) => `${HERE}${path}`;
const there = (path: string) => `http://cdn.test${path}`;

const ACTING = Object.fromEntries(ORIGIN_ACTING_RESPONSE_HEADERS.map((name) => [name, 'x']));
const ANSWER = {
  setCookies: ['planted=1'],
  headers: { ...ACTING, 'content-type': 'image/png', 'Clear-Site-Data': '"cookies"' },
};

/** A chain that went through `urls` in order, the first being where the request began. */
function chainThrough(params: { urls: string[]; cors: boolean }): FetchChain {
  const [first, ...rest] = params.urls;
  const chain = new FetchChain({
    context: { documentOrigin: HERE, cors: params.cors, cookie: undefined },
    request: { url: first!, method: 'GET', headers: {} },
  });
  let from = first!;

  for (const to of rest) {
    chain.followedBy({ from, to, headers: {} });
    from = to;
  }

  return chain;
}

describe('the answer a chain gives the browser', () => {
  it.each([
    ['left the origin', [own('/a'), there('/b')], false],
    ['left the origin and came back', [own('/a'), there('/b'), own('/c')], false],
    ['left the origin, in CORS mode', [own('/a'), there('/b')], true],
    ['began on another origin and came to the document', [there('/a'), own('/b')], false],
  ])('has no header that acts on an origin when the chain %s', (_name, urls, cors) => {
    const answer = chainThrough({ urls, cors }).answer(ANSWER);

    expect(answer.setCookies).toEqual([]);
    expect(answer.headers).toEqual({ 'content-type': 'image/png' });
  });

  it.each([
    ['went nowhere', [own('/a')]],
    ['stayed on the origin', [own('/a'), own('/b'), own('/c')]],
    ['stayed on another origin than the document, where it began', [there('/a'), there('/b')]],
  ])('is whole when the chain %s', (_name, urls) => {
    const answer = chainThrough({ urls, cors: false }).answer(ANSWER);

    expect(answer).toEqual(ANSWER);
  });

  it('cuts the same headers of an answer that has its cookies among them', () => {
    const chain = chainThrough({ urls: [own('/a'), there('/b')], cors: true });

    expect(chain.answerHeaders({ 'set-cookie': ['a=1'], 'x-kept': ['1'] })).toEqual({
      'x-kept': ['1'],
    });
  });
});
