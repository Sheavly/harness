import { describe, expect, it } from 'vitest';
import { MAX_CONSOLE_TEXT } from '../driver.constants.js';
import { cutText } from '../console-entry.utils.js';

describe('the text of a console entry', () => {
  it('shows every address without its query, its fragment and its user name', () => {
    expect(
      cutText(
        "Access to fetch at 'https://user:pw@api.test:8443/v1/items?token=abc&x=1#frag' from origin 'http://app.test' blocked",
      ),
    ).toBe(
      "Access to fetch at 'https://api.test:8443/v1/items' from origin 'http://app.test/' blocked",
    );
    expect(cutText('GET http://a.test/p?k=v net::ERR_FAILED and ws://b.test/s?t=1')).toBe(
      'GET http://a.test/p net::ERR_FAILED and ws://b.test/s',
    );
  });

  it('leaves a text with no address as it is, and cuts a long one', () => {
    expect(cutText('plain text, a=b?c#d')).toBe('plain text, a=b?c#d');
    expect(cutText('x'.repeat(MAX_CONSOLE_TEXT + 40))).toBe(`${'x'.repeat(MAX_CONSOLE_TEXT)}…`);
  });

  it('shows an address that does not parse as an unknown one, never as it was written', () => {
    expect(cutText('see https://[bad?secret=1')).toBe('see unknown address');
  });

  it('reads only the first part of a very long text, so it costs the same', () => {
    const long = `${'y'.repeat(100)} http://a.test/p?secret=1 ${'a.'.repeat(30_000)}`;
    const started = performance.now();
    const shown = cutText(long);

    expect(shown).toContain('http://a.test/p');
    expect(shown).not.toContain('secret');
    expect(shown.length).toBeLessThanOrEqual(MAX_CONSOLE_TEXT + 1);
    expect(performance.now() - started).toBeLessThan(200);
  });

  it('cuts an address that a cut would have left half way, query and all', () => {
    const text = `${'a'.repeat(MAX_CONSOLE_TEXT * 4 - 10)} http://a.test/p?secret=12345678901234567890`;

    expect(cutText(text)).not.toContain('secret');
  });
});
