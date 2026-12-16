// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { ALLOWED_ATTRIBUTES, ALLOWED_ELEMENTS, ALLOWED_TABINDEX } from '../safe-dom.constants.js';
import { unsafeMarkupIn } from '../safe-dom.fake.js';

/** A tree of elements from markup, which a test of the rules may write (the web UI never does). */
function dom(markup: string): HTMLElement {
  const root = document.createElement('div');

  root.innerHTML = markup;

  return root;
}

/** A `div` holding one element made by `createElement`, which the parser would move or drop (`frame`, `keygen`). */
function holding(tag: string): HTMLElement {
  const root = document.createElement('div');

  root.append(document.createElement(tag));

  return root;
}

/** An element with one attribute set the way a script would set it. */
function withAttribute(params: { tag?: string; name: string; value: string }): HTMLElement {
  const element = document.createElement(params.tag ?? 'div');
  const root = document.createElement('div');

  element.setAttribute(params.name, params.value);
  root.append(element);

  return root;
}

const found = (root: Node, problem: string) =>
  unsafeMarkupIn(root).some((line) => line.includes(problem));

/** The elements the sweep refuses by name, none of which the allow-list may ever hold. */
const FORBIDDEN = [
  'script',
  'style',
  'iframe',
  'frame',
  'object',
  'embed',
  'svg',
  'math',
  'link',
  'meta',
  'base',
  'template',
  'noscript',
  'dialog',
  'audio',
  'video',
  'source',
  'track',
  'picture',
  'canvas',
  'applet',
  'keygen',
  'portal',
  'slot',
];

describe('the DOM sweep allows only the elements the catalogue draws', () => {
  it.each(FORBIDDEN)('refuses a %s element by name', (tag) => {
    expect(found(holding(tag), `${tag} element is not allowed`)).toBe(true);
  });

  it('refuses an element of the SVG and MathML namespaces, whatever it is called', () => {
    expect(found(dom('<svg><circle></circle></svg>'), 'svg element is not allowed')).toBe(true);
    expect(found(dom('<math><mi>x</mi></math>'), 'math element is not allowed')).toBe(true);
    expect(
      found(dom('<svg><a href="https://example.com">x</a></svg>'), 'a element is not allowed'),
    ).toBe(true);
  });

  it('refuses an element nobody has heard of, by default', () => {
    expect(found(holding('blink'), 'blink element is not allowed')).toBe(true);
    expect(found(holding('x-widget'), 'x-widget element is not allowed')).toBe(true);
  });

  it('holds none of the forbidden elements in its allow-list', () => {
    expect(ALLOWED_ELEMENTS.filter((tag) => FORBIDDEN.includes(tag))).toEqual([]);
    expect(new Set(ALLOWED_ELEMENTS).size).toBe(ALLOWED_ELEMENTS.length);
  });

  it.each(ALLOWED_ELEMENTS.filter((tag) => !['html', 'head', 'body', 'img'].includes(tag)))(
    'lets a %s element through',
    (tag) => {
      expect(unsafeMarkupIn(holding(tag))).toEqual([]);
    },
  );

  it('refuses an element put into the head, and one inside a template or a shadow root', () => {
    const style = document.createElement('style');

    document.head.append(style);

    try {
      expect(found(document.documentElement, 'style element in <head>')).toBe(true);
    } finally {
      style.remove();
    }

    const template = document.createElement('template');

    template.content.append(document.createElement('script'));
    expect(found(holding('div'), 'script')).toBe(false);

    const host = document.createElement('div');

    host.append(template);
    expect(found(host, 'template element is not allowed')).toBe(true);
    expect(found(host, 'script element is not allowed')).toBe(true);

    const shadowHost = document.createElement('p');

    shadowHost.attachShadow({ mode: 'open' }).append(document.createElement('iframe'));
    expect(found(shadowHost, 'iframe element is not allowed')).toBe(true);
  });
});

describe('the DOM sweep allows only the attributes the catalogue sets', () => {
  it.each([
    ['xlink:href', 'https://example.com'],
    ['poster', 'https://example.com/a.png'],
    ['srcset', 'a.png 1x'],
    ['ping', 'https://example.com'],
    ['background', 'a.png'],
    ['data', 'a.swf'],
    ['cite', 'https://example.com'],
    ['manifest', 'a.appcache'],
    ['contenteditable', 'true'],
    ['draggable', 'true'],
    ['autofocus', ''],
    ['accesskey', 'x'],
    ['is', 'x-widget'],
    ['slot', 'x'],
    ['style', 'color: red'],
    ['srcdoc', '<p>x</p>'],
    ['formaction', '/x'],
    ['action', '/x'],
    ['width', '10'],
    ['height', '10'],
    ['unheard-of', 'x'],
  ])('refuses the %s attribute by name', (name, value) => {
    expect(found(withAttribute({ name, value }), `${name} attribute on <div> is not allowed`)).toBe(
      true,
    );
  });

  it.each([['onclick'], ['onerror'], ['onload'], ['OnClick'], ['ONMOUSEOVER']])(
    'refuses the %s handler, in any case',
    (name) => {
      expect(
        found(
          withAttribute({ name, value: 'alert(1)' }),
          `inline handler ${name.toLowerCase()} on <div>`,
        ),
      ).toBe(true);
    },
  );

  /** A value each allow-listed attribute accepts, on an `input` (or the element it needs). */
  const VALID: Record<string, string> = {
    id: 'v-a1',
    class: 'sw-field',
    role: 'alert',
    title: 'a title',
    alt: 'a chart',
    lang: 'en-GB',
    dir: 'rtl',
    rel: 'noopener noreferrer',
    target: '_blank',
    type: 'text',
    name: 'v-n1',
    value: 'draft',
    placeholder: 'type here',
    checked: '',
    disabled: '',
    readonly: '',
    required: '',
    selected: '',
    multiple: '',
    min: '-1.5',
    max: '10',
    step: '0.5',
    maxlength: '64',
    minlength: '1',
    for: 'v-a1',
    colspan: '2',
    rowspan: '2',
    scope: 'col',
    headers: 'v-a1',
    open: '',
    autocomplete: 'off',
    inputmode: 'numeric',
    hidden: '',
    novalidate: '',
    decoding: 'async',
  };

  it('lets through every attribute of the allow-list with a value it accepts', () => {
    const plain = ALLOWED_ATTRIBUTES.filter(
      (name) => !['href', 'src', 'tabindex', 'role', 'target', 'rel'].includes(name),
    );

    expect(plain.filter((name) => VALID[name] === undefined)).toEqual([]);

    for (const name of plain) {
      const tag = name === 'type' || name === 'value' || name === 'name' ? 'input' : 'div';
      const root = withAttribute({ tag, name, value: VALID[name] ?? '' });
      // `for` and `headers` point at an id this one element does not have: the rule under test is the value.
      const problems = unsafeMarkupIn(root).filter((line) => !line.includes('does not resolve'));

      expect(problems, name).toEqual([]);
    }
  });

  it('lets through aria-* and data-* attributes, an ARIA reference to an id that exists', () => {
    expect(unsafeMarkupIn(withAttribute({ name: 'aria-label', value: 'Close' }))).toEqual([]);
    expect(unsafeMarkupIn(withAttribute({ name: 'data-component', value: 'go' }))).toEqual([]);
    expect(unsafeMarkupIn(dom('<p id="v-a" aria-describedby="v-b"></p><p id="v-b"></p>'))).toEqual(
      [],
    );
  });

  it('lets through tabindex -1 anywhere and 0 on what is focusable or scrolls, and refuses the rest', () => {
    const on = (tag: string, value: string) => withAttribute({ tag, name: 'tabindex', value });

    expect(unsafeMarkupIn(on('div', '-1'))).toEqual([]);
    expect(unsafeMarkupIn(on('button', '0'))).toEqual([]);
    expect(unsafeMarkupIn(on('pre', '0'))).toEqual([]);
    expect(ALLOWED_TABINDEX).toEqual(['-1', '0']);
    expect(found(on('div', '0'), 'tabindex 0 is for what is focusable')).toBe(true);
    expect(found(on('button', '1'), 'tabindex attribute on <button>')).toBe(true);
    expect(found(on('button', 'x'), 'tabindex attribute on <button>')).toBe(true);
  });

  it('lets href go on an anchor and src on an image only', () => {
    expect(
      found(
        withAttribute({ name: 'href', value: 'https://example.com' }),
        'href attribute on <div>',
      ),
    ).toBe(true);
    expect(
      found(
        withAttribute({ tag: 'input', name: 'src', value: 'blob:x' }),
        'src attribute on <input> is not allowed',
      ),
    ).toBe(true);
    expect(
      found(
        withAttribute({ tag: 'button', name: 'src', value: 'blob:x' }),
        'src attribute on <button> is not allowed',
      ),
    ).toBe(true);
  });

  it('refuses an input that is an image', () => {
    expect(
      found(
        withAttribute({ tag: 'input', name: 'type', value: 'image' }),
        'the type image is not allowed on <input>',
      ),
    ).toBe(true);
    expect(unsafeMarkupIn(withAttribute({ tag: 'input', name: 'type', value: 'text' }))).toEqual(
      [],
    );
  });

  it.each([
    ['href', 'a', 'javascript:alert(1)', 'javascript: URL in href of <a>'],
    ['href', 'a', ' JaVa\tScRiPt:alert(1)', 'javascript: URL in href of <a>'],
    ['src', 'img', 'data:image/png;base64,AAAA', 'data: URL in src of <img>'],
    ['action', 'form', 'javascript:alert(1)', 'javascript: URL in action of <form>'],
    ['formaction', 'button', 'data:text/html,x', 'data: URL in formaction of <button>'],
    ['poster', 'div', 'javascript:alert(1)', 'javascript: URL in poster of <div>'],
    ['xlink:href', 'div', 'vbscript:x', 'vbscript: URL in xlink:href of <div>'],
  ])('refuses a script or document URL in %s of a %s', (name, tag, value, problem) => {
    expect(found(withAttribute({ tag, name, value }), problem)).toBe(true);
  });

  it.each([
    ['aria-label', 'a\u202Eb'],
    ['alt', 'a\u200Bb'],
    ['title', 'a\u001Bb'],
    ['value', 'a\u0007b'],
    ['placeholder', 'a\u2066b'],
    ['data-component', 'a\uFEFFb'],
    ['href', 'https://example.com/\u202E'],
  ])('refuses a hidden character in the %s attribute', (name, value) => {
    expect(found(withAttribute({ tag: 'a', name, value }), `character U+`)).toBe(true);
    expect(found(withAttribute({ tag: 'a', name, value }), `in the ${name} attribute of <a>`)).toBe(
      true,
    );
  });
});

describe('the DOM sweep names the other unsafe things it finds', () => {
  it('says nothing about plain text and the controls a page draws', () => {
    const page = dom(
      '<div data-component="go"><button type="button" data-press="">Go</button><p role="alert">action failed</p></div><input data-field="title" type="text" value="x">',
    );

    expect(unsafeMarkupIn(page)).toEqual([]);
  });

  it('accepts an image that is a blob, and refuses one that is not', () => {
    expect(unsafeMarkupIn(dom('<img src="blob:https://example.com/1" alt="a chart">'))).toEqual([]);
    expect(unsafeMarkupIn(dom('<img src="https://example.com/a.png" alt="a chart">'))).toEqual([
      '<img> whose src is not a blob',
    ]);
    expect(unsafeMarkupIn(dom('<img alt="a chart">'))).toEqual(['<img> whose src is not a blob']);
  });

  it('holds an anchor to http, https and mailto, with rel and its destination shown', () => {
    const rel = 'rel="noopener noreferrer"';

    expect(
      unsafeMarkupIn(
        dom(
          `<a href="https://example.com/docs" ${rel}>Docs</a><span>https://example.com/docs</span>`,
        ),
      ),
    ).toEqual([]);
    expect(
      unsafeMarkupIn(dom(`<a href="https://example.com" ${rel}>https://example.com</a>`)),
    ).toEqual([]);
    expect(
      unsafeMarkupIn(dom(`<p><a href="mailto:a@example.com" ${rel}>Write</a> a@example.com</p>`)),
    ).toEqual([]);
    expect(unsafeMarkupIn(dom(`<a href="ftp://example.com" ${rel}>ftp://example.com</a>`))).toEqual(
      ['<a> with a scheme that is not http, https or mailto'],
    );
  });

  it('refuses an anchor with no rel, one with half of it, and one whose destination is hidden', () => {
    expect(unsafeMarkupIn(dom('<a href="https://example.com">https://example.com</a>'))).toEqual([
      '<a> without rel="noopener noreferrer"',
    ]);
    expect(
      unsafeMarkupIn(dom('<a href="https://example.com" rel="noopener">https://example.com</a>')),
    ).toEqual(['<a> without rel="noopener noreferrer"']);
    expect(
      unsafeMarkupIn(dom('<a href="https://example.com" rel="noopener noreferrer">Docs</a>')),
    ).toEqual(['<a> whose destination is not shown']);
  });

  it('refuses a control, bidi or zero-width character in the text, and keeps tab and newline', () => {
    const text = (value: string) => {
      const root = document.createElement('div');

      root.textContent = value;

      return unsafeMarkupIn(root);
    };

    expect(text('a\u001bb')).toEqual(['character U+001B in the text']);
    expect(text('a\u0007b')).toEqual(['character U+0007 in the text']);
    expect(text('a\u202Eb')).toEqual(['character U+202E in the text']);
    expect(text('a\u200Bb')).toEqual(['character U+200B in the text']);
    expect(text('a\tb\nc\r')).toEqual([]);
  });

  it('reads a hostile string drawn as text as nothing but text', () => {
    const root = document.createElement('div');
    const paragraph = document.createElement('p');

    paragraph.textContent = '<img src=x onerror=alert(1)><script>alert(1)</script>';
    root.append(paragraph);

    expect(unsafeMarkupIn(root)).toEqual([]);
  });
});
