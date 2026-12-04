import { describe, expect, it } from 'vitest';
import { API_ROUTES } from '../api.constants.js';
import { openApiDocument } from '../api.utils.js';
import { EXTENSION_ROUTES } from '../extension-routes.constants.js';

const PATH = '/conversations/{id}/extensions/{extension}/{action}';

describe('the generic extension route', () => {
  it('is the only route of the contract with an open body, and one entry of the typed table', () => {
    expect(Object.keys(EXTENSION_ROUTES)).toEqual(['callExtensionAction']);
    expect(API_ROUTES.callExtensionAction).toBe(EXTENSION_ROUTES.callExtensionAction);

    const open = Object.entries(API_ROUTES).filter(
      ([, route]) =>
        'body' in route &&
        route.body.safeParse({ any: ['json'] }).success &&
        route.body.safeParse(null).success,
    );

    expect(open.map(([name]) => name)).toEqual(['callExtensionAction']);
  });

  it('is private, a change, and carries the conversation in its path', () => {
    expect(API_ROUTES.callExtensionAction).toMatchObject({
      effect: 'change',
      method: 'post',
      path: PATH,
    });
    expect('public' in API_ROUTES.callExtensionAction).toBe(false);
  });

  it('takes and answers any JSON value, and nothing that is not JSON', () => {
    const { body, response } = API_ROUTES.callExtensionAction;

    for (const value of [null, 1, 'x', [1, { a: null }], { nested: { list: [true] } }]) {
      expect(body.safeParse(value).success).toBe(true);
      expect(response.schema.safeParse(value).success).toBe(true);
    }

    for (const value of [undefined, () => 1, Symbol('x'), Number.NaN, 1n]) {
      expect(body.safeParse(value).success).toBe(false);
    }
  });

  it('is documented as exactly one OpenAPI path, whatever actions the extensions serve', () => {
    const { paths } = openApiDocument();
    const family = Object.keys(paths).filter((path) => path.includes('/extensions/'));

    expect(family).toEqual([PATH]);
    expect(paths[PATH]?.post).toMatchObject({
      operationId: 'callExtensionAction',
      parameters: [
        { name: 'id', in: 'path' },
        { name: 'extension', in: 'path' },
        { name: 'action', in: 'path' },
      ],
      requestBody: {
        content: { 'application/json': { schema: { $ref: '#/components/schemas/JsonValue' } } },
      },
      responses: {
        200: {
          content: { 'application/json': { schema: { $ref: '#/components/schemas/JsonValue' } } },
        },
      },
    });
  });
});
