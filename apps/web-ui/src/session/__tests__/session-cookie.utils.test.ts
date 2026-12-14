import { describe, expect, it } from 'vitest';
import { expiredSessionCookie, readSessionKey, sessionCookie } from '../session-cookie.utils.js';
import { SESSION_ABSOLUTE_MS, SESSION_COOKIE_MAX_AGE_SECONDS } from '../session.constants.js';

const KEY = 'Q'.repeat(43);

describe('the session cookie the gateway sets', () => {
  it('has exactly HttpOnly, SameSite=Strict, Path=/ and a Max-Age: no Domain, no Secure', () => {
    expect(sessionCookie({ key: KEY })).toBe(
      `sheavly_ui=${KEY}; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200`,
    );
  });

  it('lives exactly as long as a session can, whatever that limit is', () => {
    expect(sessionCookie({ key: KEY })).toContain(`Max-Age=${SESSION_ABSOLUTE_MS / 1000}`);
    expect(SESSION_COOKIE_MAX_AGE_SECONDS * 1000).toBe(SESSION_ABSOLUTE_MS);
  });

  it('is ended in the browser by a cookie of the same attributes with Max-Age=0', () => {
    expect(expiredSessionCookie()).toBe(
      'sheavly_ui=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0',
    );
  });
});

describe('the session key a request carries', () => {
  it('is read from the one Cookie header, among other cookies', () => {
    expect(readSessionKey({ rawHeaders: ['Cookie', `a=1; sheavly_ui=${KEY}; b=2`] })).toBe(KEY);
    expect(readSessionKey({ rawHeaders: ['cookie', `sheavly_ui=${KEY}`] })).toBe(KEY);
  });

  it.each([
    ['no Cookie header', []],
    ['an empty cookie header', ['Cookie', '']],
    ['another cookie only', ['Cookie', 'other=1']],
    ['a cookie that only ends like the name', ['Cookie', `xsheavly_ui=${KEY}`]],
    ['the session cookie twice in one header', ['Cookie', `sheavly_ui=${KEY}; sheavly_ui=${KEY}`]],
    ['two Cookie headers', ['Cookie', `sheavly_ui=${KEY}`, 'Cookie', `sheavly_ui=${KEY}`]],
    ['an id that is too short', ['Cookie', `sheavly_ui=${KEY.slice(1)}`]],
    ['an id that is too long', ['Cookie', `sheavly_ui=${KEY}Q`]],
    ['an id with a character outside the alphabet', ['Cookie', `sheavly_ui=${KEY.slice(1)}!`]],
    ['a quoted id', ['Cookie', `sheavly_ui="${KEY}"`]],
    ['an empty id', ['Cookie', 'sheavly_ui=']],
  ])('is nothing for %s', (_name, rawHeaders) => {
    expect(readSessionKey({ rawHeaders })).toBeUndefined();
  });
});
