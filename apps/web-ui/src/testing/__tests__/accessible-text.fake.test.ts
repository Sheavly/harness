// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { accessibleTextOf } from '../accessible-text.fake.js';

/** A tree of elements from markup, which a test of the reader may write (the web UI never does). */
function dom(markup: string): HTMLElement {
  const root = document.createElement('div');

  root.innerHTML = markup;

  return root;
}

describe('the accessible text a jsdom test reads', () => {
  it('reads text nodes in tree order, one string for each', () => {
    expect(accessibleTextOf(dom('<p>one</p><p>two <b>three</b></p>'))).toBe('one\ntwo \nthree');
  });

  it('skips what a user does not read: hidden, aria-hidden, script, style and template', () => {
    const root = dom(
      '<p>shown</p><p hidden>a</p><p aria-hidden="true">b</p><script>c</script><style>d</style><template>e</template>',
    );

    expect(accessibleTextOf(root)).toBe('shown');
  });

  it('keeps what aria-hidden="false" holds', () => {
    expect(accessibleTextOf(dom('<p aria-hidden="false">kept</p>'))).toBe('kept');
  });

  it('reads the ARIA label of an element that holds no text, and not one that does', () => {
    expect(accessibleTextOf(dom('<button aria-label="Close"></button>'))).toBe('Close');
    expect(accessibleTextOf(dom('<button aria-label="Close">X</button>'))).toBe('X');
  });

  it('reads the alt of an image that drew no text, and nothing for an empty alt', () => {
    expect(accessibleTextOf(dom('<img alt="a chart">'))).toBe('a chart');
    expect(accessibleTextOf(dom('<img alt="">'))).toBe('');
  });

  it("does not read a hidden element's label", () => {
    expect(accessibleTextOf(dom('<button hidden aria-label="Close"></button>'))).toBe('');
  });

  it('reads the characters of a hostile string as they are, not as markup', () => {
    const root = document.createElement('div');
    const paragraph = document.createElement('p');

    paragraph.textContent = '<img src=x onerror=alert(1)><script>alert(1)</script>';
    root.append(paragraph);

    expect(accessibleTextOf(root)).toBe('<img src=x onerror=alert(1)><script>alert(1)</script>');
  });
});
