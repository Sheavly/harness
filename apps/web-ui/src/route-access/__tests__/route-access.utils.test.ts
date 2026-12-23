import { API_ROUTES } from '@sheavly/protocol/api/api.constants';
import type { ApiRoute, RouteName } from '@sheavly/protocol/api/api.types';
import { describe, expect, it } from 'vitest';
import { PATH_PARAM_PATTERN, ROUTE_ACCESS } from '../route-access.constants.js';
import { matchRoute } from '../route-access.utils.js';

const ROUTES = Object.entries(API_ROUTES) as [RouteName, ApiRoute][];
const FORWARDED = ROUTES.filter(([name]) => ROUTE_ACCESS[name] === 'forward');
const WITHHELD = ROUTES.filter(([name]) => ROUTE_ACCESS[name] === 'withhold');

// The routes the gateway forwards, written out: adding one here is a reviewed change.
const FORWARDED_NAMES = [
  'answerApproval',
  'callExtensionAction',
  'cancelNode',
  'closeConversation',
  'deleteStoredConversation',
  'getAttachment',
  'getConversation',
  'getHealth',
  'getMessages',
  'getQueue',
  'getStoredConversationMigration',
  'getTree',
  'getUsage',
  'listConversations',
  'messageNode',
  'migrateStoredConversation',
  'queryHistoryPage',
  'queryStoredConversations',
  'querySkills',
  'renameConversation',
  'renameStoredConversation',
  'reopenConversation',
  'sendPrompt',
  'setQueue',
  'startConversation',
  'stopPrompt',
  'streamChannels',
  'streamLiveFrames',
  'switchModel',
  'uploadAttachment',
  'yieldPrompt',
];

// The routes it withholds: what a page holding a session must never reach.
const WITHHELD_NAMES = [
  'allowCommand',
  'bindWorkspace',
  'checkCredential',
  'deleteCredential',
  'deleteModel',
  'deleteProfile',
  'getModel',
  'getProfile',
  'getSetup',
  'listAdapters',
  'listModelCatalog',
  'putCredential',
  'putModel',
  'putProfile',
  'queryHandshake',
  'queryModels',
  'queryPermissions',
  'queryTrustedWorkspaces',
  'queryWorkspaceProfile',
  'revokeCommand',
  'revokeWorkspace',
  'setDefaultProfile',
  'setPermissionMode',
  'setTerminalSettings',
  'trustWorkspace',
  'unbindWorkspace',
];

function concretePath(route: ApiRoute): string {
  return `/api${route.path.replace(/\{\w+\}/g, 'abc-123')}`;
}

describe('the route allow-list', () => {
  it('classifies every route of the API and nothing else', () => {
    expect(Object.keys(ROUTE_ACCESS).sort()).toEqual(Object.keys(API_ROUTES).sort());
  });

  it('forwards exactly the routes a UI needs and withholds all the others', () => {
    expect(FORWARDED.map(([name]) => name).sort()).toEqual(FORWARDED_NAMES.sort());
    expect(WITHHELD.map(([name]) => name).sort()).toEqual(WITHHELD_NAMES.sort());
  });

  it.each(FORWARDED.map(([name, route]) => [name, route] as const))(
    'forwards %s by its method and path, rebuilt from the route',
    (name, route) => {
      const matched = matchRoute({
        method: route.method.toUpperCase(),
        path: concretePath(route),
        query: '',
      });

      expect(matched?.route.name).toBe(name);
      expect(matched?.upstreamTarget).toBe(route.path.replace(/\{\w+\}/g, 'abc-123'));
    },
  );

  it.each(FORWARDED.map(([name, route]) => [name, route] as const))(
    'does not match %s for another method',
    (_name, route) => {
      const others = ['GET', 'POST', 'PUT', 'DELETE', 'QUERY'].filter(
        (method) => method !== route.method.toUpperCase(),
      );

      for (const method of others) {
        const matched = matchRoute({ method, path: concretePath(route), query: '' });

        expect(matched?.route.name).not.toBe(_name);
      }
    },
  );

  it.each(WITHHELD.map(([name, route]) => [name, route] as const))(
    'answers %s as if it did not exist, for its own method and path',
    (_name, route) => {
      expect(
        matchRoute({ method: route.method.toUpperCase(), path: concretePath(route), query: '' }),
      ).toBeUndefined();
    },
  );

  it('matches nothing outside the API, and nothing of the API root alone', () => {
    for (const path of ['/', '/conversations', '/api', '/apix/conversations', '/session']) {
      expect(matchRoute({ method: 'GET', path, query: '' })).toBeUndefined();
    }
  });

  it('does not match a path with more or fewer segments than the route', () => {
    expect(matchRoute({ method: 'GET', path: '/api/conversations/c1/extra/x', query: '' })).toBe(
      undefined,
    );
    expect(matchRoute({ method: 'GET', path: '/api/health/more', query: '' })).toBeUndefined();
    expect(matchRoute({ method: 'GET', path: '/api/conversations/', query: '' })).toBeUndefined();
  });
});

describe('a path parameter', () => {
  const at = (value: string) =>
    matchRoute({ method: 'GET', path: `/api/conversations/${value}`, query: '' });

  it.each(['abc', 'a1B2', 'a.b-c_d~e:f@g', 'x'.repeat(128), '019e-4c2a'])('accepts %s', (value) => {
    expect(at(value)?.upstreamTarget).toBe(`/conversations/${value}`);
  });

  it.each([
    ['a percent escape', 'a%41'],
    ['an escaped slash', 'a%2fb'],
    ['a space', 'a b'],
    ['a semicolon', 'a;b'],
    ['a question mark', 'a?b'],
    ['a star', 'a*'],
    ['a plus', 'a+b'],
    ['a comma', 'a,b'],
    ['a quote', "a'b"],
    ['a backslash', 'a\\b'],
    ['129 characters', 'x'.repeat(129)],
    ['non-ASCII letters', 'åäö'],
  ])('refuses %s', (_name, value) => {
    expect(at(value)).toBeUndefined();
    expect(PATH_PARAM_PATTERN.test(value)).toBe(false);
  });
});

describe('the query string', () => {
  const upload = (query: string) =>
    matchRoute({ method: 'POST', path: '/api/conversations/c1/attachments', query });

  it('is rebuilt from the declared key of an upload and nothing else', () => {
    expect(upload('?name=a.txt')?.upstreamTarget).toBe('/conversations/c1/attachments?name=a.txt');
    expect(upload('?name=a%20b%C3%A5.txt')?.upstreamTarget).toBe(
      '/conversations/c1/attachments?name=a+b%C3%A5.txt',
    );
    expect(upload('')?.upstreamTarget).toBe('/conversations/c1/attachments');
  });

  it.each([
    ['an unknown key', '?other=1'],
    ['a known key and an unknown one', '?name=a&other=1'],
    ['a repeated key', '?name=a&name=b'],
    ['a value over the limit', `?name=${'x'.repeat(1025)}`],
  ])('refuses %s on an upload', (_name, query) => {
    expect(upload(query)).toBeUndefined();
  });

  it.each([
    ['GET', '/api/conversations'],
    ['GET', '/api/health'],
    ['POST', '/api/conversations'],
    ['QUERY', '/api/conversations/c1/subscribe'],
    ['GET', '/api/conversations/c1/attachments/a1'],
  ])('is refused on %s %s, which takes none', (method, path) => {
    expect(matchRoute({ method, path, query: '' })).toBeDefined();
    expect(matchRoute({ method, path, query: '?x=1' })).toBeUndefined();
    expect(matchRoute({ method, path, query: '?' })).toBeUndefined();
  });
});

describe('what is derived from the route table', () => {
  const find = (method: string, path: string) => matchRoute({ method, path, query: '' })?.route;

  it('gives an upload its raw body, the declared size limit and the declared query key', () => {
    const route = find('POST', '/api/conversations/c1/attachments');

    expect(route?.bodyKind).toBe('raw');
    expect(route?.maxBodyBytes).toBe(
      'rawBody' in API_ROUTES.uploadAttachment ? API_ROUTES.uploadAttachment.rawBody.maxBytes : -1,
    );
    expect(route?.queryKeys).toEqual(['name']);
  });

  it('marks the event stream and the download, which the proxy treats differently', () => {
    expect(find('QUERY', '/api/conversations/c1/subscribe')?.isStream).toBe(true);
    expect(find('GET', '/api/conversations/c1/attachments/a1')?.isDownload).toBe(true);
    expect(find('GET', '/api/conversations')?.isStream).toBe(false);
    expect(find('GET', '/api/conversations')?.isDownload).toBe(false);
  });

  it('marks the live frames route as a stream of frames that takes a JSON body and no query', () => {
    const live = find('QUERY', '/api/conversations/c1/live');

    expect(live).toMatchObject({
      name: 'streamLiveFrames',
      isStream: true,
      isFrames: true,
      isDownload: false,
      bodyKind: 'json',
      queryKeys: [],
    });
    expect(find('QUERY', '/api/conversations/c1/subscribe')?.isFrames).toBe(false);
    expect(matchRoute({ method: 'QUERY', path: '/api/conversations/c1/live', query: '?x=1' })).toBe(
      undefined,
    );
  });

  it('gives a JSON route a JSON body and a route with none no body', () => {
    expect(find('POST', '/api/conversations/c1/prompts')?.bodyKind).toBe('json');
    expect(find('POST', '/api/conversations/c1/extensions/e/a')?.bodyKind).toBe('json');
    expect(find('GET', '/api/conversations/c1')?.bodyKind).toBe('none');
    expect(find('DELETE', '/api/conversations/c1')?.bodyKind).toBe('none');
  });

  it('sends the token to every route but the one that answers without it', () => {
    expect(find('GET', '/api/health')?.needsToken).toBe(false);

    for (const [name, route] of FORWARDED) {
      const matched = matchRoute({
        method: route.method.toUpperCase(),
        path: concretePath(route),
        query: '',
      });

      expect(matched?.route.needsToken, name).toBe(name !== 'getHealth');
    }
  });
});
