import { describe, expect, it, vi } from 'vitest';
import { API_ROUTES } from '@sheavly/protocol/api/api.constants';
import type { ApiRoute } from '@sheavly/protocol/api/api.types';
import { serverErrorSchema } from '@sheavly/protocol/server/server.validator';
import { testApi } from '../../testing/api.fake.js';
import { TEST_TOKEN } from '../../testing/testing.constants.js';
import { MAX_BODY_BYTES, PUBLIC_MAX_BODY_BYTES } from '../api.constants.js';

const ANY_ID = '00000000-0000-4000-8000-000000000000';

/** The routes that take a body, by name, as `API_ROUTES` declares them: no list kept here. */
const bodyRoutes = Object.entries(API_ROUTES).filter(
  ([, route]) => 'body' in route || 'rawBody' in route,
) as [string, ApiRoute][];

/** What a route reads at most: its file bound, the public cap or the JSON cap. */
function limitOf(route: ApiRoute): number {
  if (route.rawBody) return route.rawBody.maxBytes;

  return route.public ? PUBLIC_MAX_BODY_BYTES : MAX_BODY_BYTES;
}

/** A request to `route` whose `Content-Length` is one byte past what it reads, and its body of that size. */
function oversized(route: ApiRoute) {
  const size = limitOf(route) + 1;
  const path = route.path.replaceAll(/\{\w+\}/g, ANY_ID);

  return {
    path,
    init: {
      method: route.method.toUpperCase(),
      headers: {
        ...(!route.public && { authorization: `Bearer ${TEST_TOKEN}` }),
        'content-type': route.rawBody ? 'image/png' : 'application/json',
        'content-length': String(size),
      },
      // The declared length alone must be enough: no route reads a body to learn it is too long.
      body: 'x'.repeat(Math.min(size, 64)),
    },
  };
}

describe('every route that reads a body bounds it before anything parses or stores it', () => {
  it('finds the routes that take a body from the contract, files among them', () => {
    expect(bodyRoutes.length).toBeGreaterThan(20);
    expect(bodyRoutes.some(([, route]) => route.rawBody)).toBe(true);
  });

  it.each(bodyRoutes.map(([name, route]) => [name, route] as const))(
    '%s refuses a body one byte past its limit without running its handler',
    async (_name, route) => {
      const { app, conversations } = testApi({});
      // Every handler that touches a conversation does so through `Conversations`: a call on any of
      // its methods is a handler that ran. (The setup, folder and permission handlers touch none;
      // their refusal is the 413 itself, which no handler of theirs can answer.)
      const calls = Object.getOwnPropertyNames(Object.getPrototypeOf(conversations))
        .filter((name) => name !== 'constructor')
        .flatMap((name) => {
          const method: unknown = Reflect.get(conversations, name);

          return typeof method === 'function'
            ? [vi.spyOn(conversations as unknown as Record<string, () => void>, name)]
            : [];
        });
      const { path, init } = oversized(route);
      const response = await app.request(path, init);
      const refusal = serverErrorSchema.parse(await response.json());

      expect(calls.flatMap((spy) => spy.mock.calls)).toEqual([]);
      // A public route's answer stays a plain bad request: it is the one that answers anyone.
      expect({ status: response.status, code: refusal.error.code }).toEqual(
        route.public
          ? { status: 400, code: 'bad_request' }
          : { status: 413, code: 'payload_too_large' },
      );
    },
  );
});
