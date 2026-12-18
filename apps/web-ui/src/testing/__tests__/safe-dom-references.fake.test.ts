// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { unsafeMarkupIn } from '../safe-dom.fake.js';

/** A tree of elements from markup, which a test of the rules may write (the web UI never does). */
function dom(markup: string): HTMLElement {
  const root = document.createElement('div');

  root.innerHTML = markup;

  return root;
}

/** A page of hosts, each with an open shadow root holding the markup given for it. */
function withShadows(markups: string[]): HTMLElement {
  const page = document.createElement('div');

  for (const markup of markups) {
    const host = document.createElement('section');

    page.append(host);
    host.attachShadow({ mode: 'open' }).innerHTML = markup;
  }

  return page;
}

const found = (root: Node, problem: string) =>
  unsafeMarkupIn(root).some((line) => line.includes(problem));

describe('Z4: ids belong to their own tree root', () => {
  it('refuses an ARIA reference in one shadow root to an id in another', () => {
    const page = withShadows(['<p aria-labelledby="v-a"></p>', '<p id="v-a"></p>']);

    expect(found(page, 'aria-labelledby reference "v-a" on <p> does not resolve')).toBe(true);
  });

  it('refuses a reference from a shadow root to an id in the document, and the other way', () => {
    const inside = withShadows(['<p aria-describedby="v-doc"></p>']);

    inside.insertAdjacentHTML('beforeend', '<p id="v-doc"></p>');

    expect(found(inside, 'reference "v-doc"')).toBe(true);

    const outside = withShadows(['<p id="v-shadow"></p>']);

    outside.insertAdjacentHTML('beforeend', '<p aria-controls="v-shadow"></p>');

    expect(found(outside, 'reference "v-shadow"')).toBe(true);
  });

  it('resolves a reference inside its own shadow root', () => {
    const page = withShadows(['<label for="v-a">A</label><input type="text" id="v-a">']);

    expect(unsafeMarkupIn(page)).toEqual([]);
  });

  it('lets the same id live in two shadow roots and in the document: ids are scoped per root', () => {
    const page = withShadows(['<p id="v-a"></p>', '<p id="v-a"></p>']);

    page.insertAdjacentHTML('beforeend', '<p id="v-a"></p>');

    expect(unsafeMarkupIn(page)).toEqual([]);
  });

  it('still refuses an id that repeats inside one root', () => {
    expect(found(withShadows(['<p id="v-a"></p><p id="v-a"></p>']), 'duplicate id "v-a"')).toBe(
      true,
    );
    expect(found(dom('<p id="v-a"></p><p id="v-a"></p>'), 'duplicate id "v-a"')).toBe(true);
  });
});

describe('Z4: a label names something it can label', () => {
  it.each([
    ['<div id="v-a"></div>', 'div'],
    ['<p id="v-a"></p>', 'p'],
    ['<span id="v-a"></span>', 'span'],
    ['<a id="v-a" href="https://good.test" rel="noopener noreferrer">https://good.test</a>', 'a'],
    ['<input type="hidden" id="v-a">', 'input'],
  ])('refuses a for that points at %s', (target, tag) => {
    const label = `<label for="v-a">L</label>${target}`;

    expect(found(dom(label), `which a label cannot label`)).toBe(true);
    expect(found(dom(label), `names <${tag}>`)).toBe(true);
  });

  it.each([
    '<input type="text" id="v-a">',
    '<input type="checkbox" id="v-a">',
    '<select id="v-a"></select>',
    '<textarea id="v-a"></textarea>',
    '<button type="button" id="v-a"></button>',
    '<progress id="v-a"></progress>',
    '<output id="v-a"></output>',
  ])('lets a for point at %s', (target) => {
    expect(unsafeMarkupIn(dom(`<label for="v-a">L</label>${target}`))).toEqual([]);
  });

  it('lets an ARIA reference point at any element', () => {
    expect(unsafeMarkupIn(dom('<p aria-describedby="v-a"></p><div id="v-a"></div>'))).toEqual([]);
  });
});
