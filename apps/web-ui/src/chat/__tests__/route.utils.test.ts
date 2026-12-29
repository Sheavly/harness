import { describe, expect, it } from 'vitest';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import { parseRoute, routeHash } from '../route.utils.js';

const id = conversationIdSchema.parse('00000000-0000-4000-8000-000000000042');

describe('the route in the address', () => {
  it.each([{ kind: 'list' }, { kind: 'conversation', id }, { kind: 'stored', id }] as const)(
    'comes back as it went: %o',
    (route) => {
      expect(parseRoute(routeHash(route))).toEqual(route);
    },
  );

  it.each([
    '',
    '#',
    '#/',
    '#/c/',
    '#/c/not-an-id',
    '#/x/00000000-0000-4000-8000-000000000042',
    '#code=abc',
  ])('is the list for %j, which names no conversation', (hash) => {
    expect(parseRoute(hash)).toEqual({ kind: 'list' });
  });

  it('takes an id only when it is a conversation id, so nothing else reaches a route of the API', () => {
    expect(parseRoute('#/c/../../etc/passwd')).toEqual({ kind: 'list' });
    expect(parseRoute(`#/c/${id}/extra`)).toEqual({ kind: 'list' });
  });
});
