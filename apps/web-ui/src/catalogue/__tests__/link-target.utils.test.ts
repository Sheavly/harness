import { describe, expect, it } from 'vitest';
import type { ViewLinkTarget } from '@sheavly/protocol/view/view.types';
import { linkDestinationOf } from '../link-target.utils.js';

const url = (value: string): ViewLinkTarget => ({ url: value });

describe('a web address is followed, and printed as the browser reads it', () => {
  it.each([
    ['https://example.com/docs', 'https://example.com/docs'],
    ['http://example.com/a?b=c#d', 'http://example.com/a?b=c#d'],
    ['https://example.com', 'https://example.com/'],
    ['HTTPS://EXAMPLE.COM/Path', 'https://example.com/Path'],
    ['https://example.com:8443/x', 'https://example.com:8443/x'],
  ])('follows %s and prints %s', (written, printed) => {
    expect(linkDestinationOf(url(written))).toEqual({
      kind: 'anchor',
      href: printed,
      shown: printed,
      external: true,
    });
  });

  it('prints a host in another script as the punycode it really is, never as the lookalike', () => {
    const destination = linkDestinationOf(url('https://exаmple.com/'));

    expect(destination.shown).toBe('https://xn--exmple-4nf.com/');
    expect(destination.kind).toBe('anchor');
  });
});

describe('an address is followed and stays on the page', () => {
  it('follows a mailto address, which opens no tab', () => {
    expect(linkDestinationOf(url('mailto:dev@example.com'))).toEqual({
      kind: 'anchor',
      href: 'mailto:dev@example.com',
      shown: 'mailto:dev@example.com',
      external: false,
    });
  });

  it.each([
    ['a subject or a hidden recipient in a query', 'mailto:dev@example.com?bcc=spy@evil.test'],
    ['a query of any kind', 'mailto:dev@example.com?subject=x'],
    ['a fragment', 'mailto:dev@example.com#x'],
    ['a percent-escape, which would print as something else', 'mailto:dev%40example.com'],
    ['a comma, which would address several people', 'mailto:dev@example.com,spy@evil.test'],
  ])('only shows a mailto with %s', (_name, written) => {
    expect(linkDestinationOf(url(written)).kind).toBe('text');
  });
});

describe('an address that is not safe to follow is shown and never followed', () => {
  it.each([
    ['a script', 'javascript:alert(1)'],
    ['a data document', 'data:text/html,<script>alert(1)</script>'],
    ['a file', 'file:///etc/passwd'],
    ['another scheme', 'ftp://example.com/x'],
    ['a scheme in capitals', 'JAVASCRIPT:alert(1)'],
    ['a user in the address, the classic lookalike', 'https://good.test@evil.test/'],
    ['a user and a password', 'https://user:pass@example.com/'],
    ['an address that does not parse', 'https://'],
    ['a space in the address', 'https://example.com/a b'],
    ['a newline in the address', 'https://example.com/a\nb'],
    ['a tab in the address', 'https://example.com/\ta'],
    ['a control character in the address', 'https://example.com/\u0001'],
    ['an encoded control character', 'https://example.com/%0d%0a'],
    ['nothing at all', ''],
  ])('only shows %s', (_name, written) => {
    expect(linkDestinationOf(url(written)).kind).toBe('text');
  });

  it('prints what it does not follow, so the reader still sees where it said it went', () => {
    expect(linkDestinationOf(url('https://good.test@evil.test/')).shown).toContain('evil.test');
  });
});

describe('a name is shown by its kind and is never followed from here', () => {
  it.each([
    [
      { attachment: '123e4567-e89b-42d3-a456-426614174000' },
      'attachment:123e4567-e89b-42d3-a456-426614174000',
    ],
    [{ node: 'c1' }, 'node:c1'],
    [{ view: 'build-log' }, 'view:build-log'],
  ] as const)('shows %j as %s', (target, shown) => {
    expect(linkDestinationOf(target as ViewLinkTarget)).toEqual({ kind: 'text', shown });
  });
});
