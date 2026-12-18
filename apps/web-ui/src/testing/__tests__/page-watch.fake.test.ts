// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { watchPage } from '../page-watch.fake.js';

const added: Element[] = [];

/** Puts `markup` into the body as a script would, and remembers it for the cleanup. */
function appendToBody(markup: string): void {
  const holder = document.createElement('template');

  holder.innerHTML = markup;

  for (const element of [...holder.content.children]) {
    document.body.append(element);
    added.push(element);
  }
}

afterEach(() => {
  for (const element of added.splice(0)) element.remove();
});

describe('Z2: the observer judges a node alone, and leaves references to the look at each step', () => {
  it('lets a label be added, and its input in a later commit, without a false reference problem', () => {
    const watch = watchPage();

    try {
      appendToBody('<label for="v-in">Name</label>');
      expect(watch.collect()).toEqual([]);

      appendToBody('<input type="text" id="v-in">');
      expect(watch.collect()).toEqual([]);
    } finally {
      watch.stop();
    }
  });

  it('lets an anchor be added before the text that shows its destination', () => {
    const watch = watchPage();

    try {
      appendToBody(
        '<a href="https://good.test" rel="noopener noreferrer">https://good.test.evil.example</a>',
      );
      expect(watch.collect()).toEqual([]);
    } finally {
      watch.stop();
    }
  });

  it('still reports what a node does alone: an element, an attribute, a link scheme', () => {
    const watch = watchPage();

    try {
      appendToBody('<script></script>');
      appendToBody('<p onclick="x"></p>');
      appendToBody('<a href="javascript:x" rel="noopener noreferrer">x</a>');

      const problems = watch.collect();

      expect(problems).toContain('script element is not allowed');
      expect(problems).toContain('inline handler onclick on <p>');
      expect(problems.some((line) => line.includes('javascript: URL in href'))).toBe(true);
    } finally {
      watch.stop();
    }
  });
});
