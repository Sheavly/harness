import { describe, expect, it } from 'vitest';
import { joinUrl } from '../join-url.utils.js';

function joined(base: string, path: string) {
  return joinUrl({ base, path }).href;
}

describe('joinUrl', () => {
  it('keeps the path prefix of the base, which new URL(path, base) drops', () => {
    expect(new URL('/conversations', 'https://host/api').href).toBe('https://host/conversations');
    expect(joined('https://host/api', '/conversations')).toBe('https://host/api/conversations');
    expect(joined('https://host/a/b/c', '/health')).toBe('https://host/a/b/c/health');
  });

  it('does not double the slash of a base that ends with one, or many', () => {
    expect(joined('https://host/api/', '/conversations')).toBe('https://host/api/conversations');
    expect(joined('https://host/api///', '/conversations')).toBe('https://host/api/conversations');
  });

  it('is the origin and the path for a base with no path, as it always was', () => {
    expect(joined('http://127.0.0.1:4000', '/conversations')).toBe(
      'http://127.0.0.1:4000/conversations',
    );
    expect(joined('http://127.0.0.1:4000/', '/conversations')).toBe(
      'http://127.0.0.1:4000/conversations',
    );
  });

  it('keeps the encoding of a path, an encoded slash included', () => {
    expect(joined('https://host/api', '/conversations/a%2Fb')).toBe(
      'https://host/api/conversations/a%2Fb',
    );
    expect(joined('https://host/api', '/nodes/a%20b')).toBe('https://host/api/nodes/a%20b');
  });

  it('drops a query and a fragment of the base, so none leaks into a route', () => {
    expect(joined('https://host/api?token=x#frag', '/health')).toBe('https://host/api/health');
  });

  it('lets the caller add a query to the result', () => {
    const url = joinUrl({ base: 'https://host/api', path: '/attachments' });

    url.searchParams.set('name', 'a b.png');

    expect(url.href).toBe('https://host/api/attachments?name=a+b.png');
  });

  it('throws a TypeError for a base that is not an absolute URL', () => {
    expect(() => joinUrl({ base: '/api', path: '/health' })).toThrow(TypeError);
  });
});
